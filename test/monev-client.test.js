import assert from "node:assert/strict";
import test from "node:test";
import {
  createMonevClient,
  extractCookieValue,
  MonevAuthExpiredError,
} from "../src/monev/client.js";
import { createMemoryStore } from "../src/store/redis.js";
import { makeMockResponse } from "./helpers/mocks.js";

const baseConfig = {
  monev: {
    apiBase: "https://monev-api.example.test/api/v1",
    origin: "https://monev.example.test",
    bootstrapRefreshToken: "rt-initial",
  },
};

test("extractCookieValue parses active and cleared cookies", () => {
  assert.equal(
    extractCookieValue(["acw_tc=123; Path=/", "monev_refresh_token=abc.def.ghi; HttpOnly"], "monev_refresh_token"),
    "abc.def.ghi"
  );
  assert.equal(
    extractCookieValue(["monev_refresh_token=; Path=/; Max-Age=0"], "monev_refresh_token"),
    ""
  );
  assert.equal(extractCookieValue(["other=1"], "monev_refresh_token"), null);
});

test("createMonevClient rotates refresh token and retries once on 401", async () => {
  const store = createMemoryStore();
  let homeCalls = 0;
  let refreshCalls = 0;

  const mockFetch = async (url, init) => {
    const u = String(url);
    if (u.endsWith("/auth/refresh")) {
      refreshCalls++;
      if (refreshCalls === 1) {
        assert.equal(init.headers.Cookie, "monev_refresh_token=rt-initial");
        return makeMockResponse({
          status: 200,
          body: { access_token: "at-1" },
          setCookies: ["monev_refresh_token=rt-rotated-1; Path=/; HttpOnly"],
        });
      }
      assert.equal(init.headers.Cookie, "monev_refresh_token=rt-rotated-1");
      return makeMockResponse({
        status: 200,
        body: { access_token: "at-2" },
        setCookies: ["monev_refresh_token=rt-rotated-2; Path=/; HttpOnly"],
      });
    }

    if (u.endsWith("/users/me/home")) {
      homeCalls++;
      if (homeCalls === 1) {
        assert.equal(init.headers.Authorization, "Bearer at-1");
        return makeMockResponse({
          status: 401,
          headers: { "x-authentication-required": "true" },
          body: { message: "expired" },
        });
      }
      assert.equal(init.headers.Authorization, "Bearer at-2");
      return makeMockResponse({
        status: 200,
        body: { data: { date: "2026-12-28", has_attendance: false } },
      });
    }

    throw new Error(`Unexpected URL: ${u}`);
  };

  const client = createMonevClient({ store, config: baseConfig, fetchImpl: mockFetch });
  const res = await client.request("/users/me/home");

  assert.equal(res.data.date, "2026-12-28");
  assert.equal(refreshCalls, 2);
  assert.equal(homeCalls, 2);
  assert.equal(await store.getRefreshToken(), "rt-rotated-2");
  assert.equal(await store.getAccessToken(), "at-2");
});

test("createMonevClient throws MonevAuthExpiredError when refresh returns 401", async () => {
  const store = createMemoryStore();
  const mockFetch = async () =>
    makeMockResponse({
      status: 401,
      body: { error_code: "AUTHORIZATION_ERROR", message: "Sesi masuk tidak tersedia" },
      setCookies: ["monev_refresh_token=; Path=/; Max-Age=0"],
    });

  const client = createMonevClient({ store, config: baseConfig, fetchImpl: mockFetch });
  await assert.rejects(() => client.getAccessToken(), MonevAuthExpiredError);
});
