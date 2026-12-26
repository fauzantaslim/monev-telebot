import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { getConfig } from "../src/config.js";
import { fetchGitHubCommits } from "../src/git/github.js";
import { fetchGitLabCommits } from "../src/git/gitlab.js";
import { groupCommitsByRepo } from "../src/git/index.js";
import { collectProviderResults, matchesAuthorFields } from "../src/git/shared.js";
import { createFileStore, createMemoryStore } from "../src/store/redis.js";
import { makeMockResponse } from "./helpers/mocks.js";

test("createFileStore persists tokens/drafts across instances and resets when bootstrapToken changes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "monev-store-"));
  const filePath = join(dir, "session.json");

  try {
    const store1 = createFileStore(filePath, "rt-boot-1");
    assert.equal(await store1.getRefreshToken(), "rt-boot-1");

    await store1.setRefreshToken("rt-rotated");
    await store1.setDraft(123, { step: "awaiting_confirm", date: "2026-12-28" });
    await store1.setUangSakuRate(5729876);

    const store2 = createFileStore(filePath, "rt-boot-1");
    assert.equal(await store2.getRefreshToken(), "rt-rotated");
    assert.equal((await store2.getDraft(123))?.date, "2026-12-28");
    assert.equal(await store2.getUangSakuRate(), 5729876);

    // Changing bootstrap token resets persisted state cleanly
    const store3 = createFileStore(filePath, "rt-boot-2");
    assert.equal(await store3.getRefreshToken(), "rt-boot-2");
    assert.equal(await store3.getDraft(123), null);

    // Transparently migrates legacy .dev-session.json structure
    writeFileSync(
      filePath,
      JSON.stringify({
        bootstrapToken: "rt-legacy",
        refreshToken: "rt-legacy-rotated",
        uangSakuRate: 4500000,
      })
    );
    const storeLegacy = createFileStore(filePath, "rt-legacy");
    assert.equal(await storeLegacy.getRefreshToken(), "rt-legacy-rotated");
    assert.equal(await storeLegacy.getUangSakuRate(), 4500000);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("createMemoryStore enforces schedule idempotency and refresh lock serialization", async () => {
  const store = createMemoryStore();
  assert.equal(await store.claimScheduleExecution("exec-a"), true);
  assert.equal(await store.claimScheduleExecution("exec-a"), false);
  assert.equal(await store.claimScheduleExecution(null), true);

  const order = [];
  await Promise.all([
    store.withRefreshLock(async () => {
      order.push("start-1");
      await new Promise((r) => setTimeout(r, 25));
      order.push("end-1");
    }),
    store.withRefreshLock(async () => {
      order.push("start-2");
      order.push("end-2");
    }),
  ]);
  assert.deepEqual(order, ["start-1", "end-1", "start-2", "end-2"]);
});

test("git shared helpers and adapters normalize commits and isolate per-repo errors", async () => {
  assert.equal(matchesAuthorFields(["Fauzan", "fauzan@example.com"], ["fauzan"]), true);
  assert.equal(matchesAuthorFields(["Other"], ["fauzan"]), false);
  assert.equal(matchesAuthorFields(["Other"], []), true);

  const aggregated = await collectProviderResults(["ok/repo", "bad/repo"], "TestGit", async (target) => {
    if (target === "bad/repo") throw new Error("timeout");
    return [{ sha: "1234567" }];
  });
  assert.equal(aggregated.commits.length, 1);
  assert.equal(aggregated.warnings.length, 1);
  assert.match(aggregated.warnings[0], /TestGit \(bad\/repo\): timeout/);

  const mockGitFetch = async (url) => {
    const u = String(url);
    if (u.includes("api.github.com/repos/u/r/branches")) {
      return makeMockResponse({
        body: [{ name: "main" }, { name: "feat/stok" }],
      });
    }
    if (u.includes("api.github.com/repos/u/r/commits?") && u.includes("sha=main")) {
      return makeMockResponse({
        body: [
          {
            sha: "abcdef123456",
            author: { login: "fauzan" },
            commit: { message: "feat: refactor bot", author: { name: "Fauzan", date: "2026-12-28T10:00:00Z" } },
          },
        ],
      });
    }
    if (u.includes("api.github.com/repos/u/r/commits?") && u.includes("sha=feat%2Fstok")) {
      return makeMockResponse({
        body: [
          // Shared SHA with main (must be deduplicated)
          {
            sha: "abcdef123456",
            author: { login: "fauzan" },
            commit: { message: "feat: refactor bot", author: { name: "Fauzan", date: "2026-12-28T10:00:00Z" } },
          },
          // Unique commit on feature branch
          {
            sha: "999888777666",
            author: { login: "fauzan" },
            commit: { message: "feat: tambah stok barang", author: { name: "Fauzan", date: "2026-12-28T11:00:00Z" } },
          },
        ],
      });
    }
    if (u.includes("api.github.com/repos/u/r/commits/999888777666")) {
      return makeMockResponse({ body: { files: [{ filename: "src/stok.js" }] } });
    }
    if (u.includes("api.github.com/repos/u/r/commits/abcdef123456")) {
      return makeMockResponse({ body: { files: [{ filename: "src/bot/index.js" }] } });
    }
    if (u.includes("/api/v4/projects/")) {
      return makeMockResponse({ status: 404, body: "Not Found" });
    }
    throw new Error(`Unexpected URL: ${u}`);
  };

  const gh = await fetchGitHubCommits({
    token: "ghp_test",
    repos: ["u/r"],
    sinceIso: "2026-12-28T00:00:00Z",
    untilIso: "2026-12-28T23:59:59Z",
    authors: ["fauzan"],
    fetchImpl: mockGitFetch,
  });
  assert.equal(gh.commits.length, 2);
  assert.equal(gh.commits[0].sha, "9998887");
  assert.deepEqual(gh.commits[0].files, ["src/stok.js"]);
  assert.equal(gh.commits[1].sha, "abcdef1");
  assert.deepEqual(gh.commits[1].files, ["src/bot/index.js"]);

  const grouped = groupCommitsByRepo([
    ...gh.commits,
    { provider: "github", repo: "u/other", sha: "1112223", message: "fix", files: [] },
  ]);
  assert.equal(grouped.length, 2);
  assert.equal(grouped[0].repo, "u/r");
  assert.equal(grouped[0].commits.length, 2);
  assert.equal(grouped[1].repo, "u/other");

  const gl = await fetchGitLabCommits({
    token: "glpat_test",
    projects: ["group/proj"],
    sinceIso: "2026-12-28T00:00:00Z",
    untilIso: "2026-12-28T23:59:59Z",
    fetchImpl: mockGitFetch,
  });
  assert.equal(gl.commits.length, 0);
  assert.match(gl.warnings[0], /GitLab \(group\/proj\)/);
});

test("getConfig resolves Vercel Marketplace KV_REST_API_* and prefixed Upstash env vars", () => {
  const keys = [
    "UPSTASH_REDIS_REST_URL",
    "UPSTASH_REDIS_REST_TOKEN",
    "KV_REST_API_URL",
    "KV_REST_API_TOKEN",
    "STORAGE_KV_REST_API_URL",
    "STORAGE_KV_REST_API_TOKEN",
  ];
  const backup = Object.fromEntries(keys.map((k) => [k, process.env[k]]));

  try {
    for (const k of keys) delete process.env[k];

    process.env.KV_REST_API_URL = "https://kv-default.upstash.io";
    process.env.KV_REST_API_TOKEN = "kv-token-1";
    assert.deepEqual(getConfig().redis, {
      url: "https://kv-default.upstash.io",
      token: "kv-token-1",
    });

    delete process.env.KV_REST_API_URL;
    delete process.env.KV_REST_API_TOKEN;
    process.env.STORAGE_KV_REST_API_URL = "https://kv-prefixed.upstash.io";
    process.env.STORAGE_KV_REST_API_TOKEN = "kv-token-2";
    assert.deepEqual(getConfig().redis, {
      url: "https://kv-prefixed.upstash.io",
      token: "kv-token-2",
    });
  } finally {
    for (const k of keys) {
      if (backup[k] === undefined) delete process.env[k];
      else process.env[k] = backup[k];
    }
  }
});
