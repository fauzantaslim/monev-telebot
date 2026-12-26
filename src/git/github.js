/**
 * @module git/github
 * GitHub REST API adapter for daily commits across all branches (metadata & changed filenames only).
 */

import {
  collectProviderResults,
  fetchCommitFilesMap,
  fetchJsonWithTimeout,
  GIT_USER_AGENT,
  matchesAuthorFields,
} from "./shared.js";

const MAX_BRANCHES_PER_REPO = 20;

async function fetchRepoBranches({ repo, headers, fetchImpl }) {
  const branchesUrl = `https://api.github.com/repos/${repo}/branches?per_page=100`;
  const branches = await fetchJsonWithTimeout(branchesUrl, {
    headers,
    timeoutMs: 10000,
    fetchImpl,
    errorPrefix: `GitHub ${repo} branches`,
  });
  if (!Array.isArray(branches)) return [];
  return branches
    .map((b) => b?.name)
    .filter(Boolean)
    .slice(0, MAX_BRANCHES_PER_REPO);
}

function fetchBranchCommits({ repo, branch, sinceIso, untilIso, headers, fetchImpl }) {
  const listUrl = new URL(`https://api.github.com/repos/${repo}/commits`);
  if (branch) listUrl.searchParams.set("sha", branch);
  listUrl.searchParams.set("since", sinceIso);
  listUrl.searchParams.set("until", untilIso);
  listUrl.searchParams.set("per_page", "30");

  return fetchJsonWithTimeout(listUrl, {
    headers,
    fetchImpl,
    errorPrefix: `GitHub ${repo}`,
  });
}

function getCommitDateMs(item) {
  return new Date(item?.commit?.author?.date || item?.commit?.committer?.date || 0).getTime();
}

async function fetchRepoCommits({ token, repo, sinceIso, untilIso, authors, fetchImpl }) {
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": GIT_USER_AGENT,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  const branches = await fetchRepoBranches({ repo, headers, fetchImpl });
  if (branches.length === 0) return [];

  const branchResults = await Promise.allSettled(
    branches.map((branch) =>
      fetchBranchCommits({ repo, branch, sinceIso, untilIso, headers, fetchImpl })
    )
  );

  const fulfilled = branchResults.filter((r) => r.status === "fulfilled");
  if (fulfilled.length === 0) {
    const firstErr = branchResults.find((r) => r.status === "rejected");
    throw firstErr?.reason || new Error(`GitHub ${repo}: failed to fetch branch commits`);
  }

  const bySha = new Map();
  for (const res of fulfilled) {
    if (!Array.isArray(res.value)) continue;
    for (const item of res.value) {
      if (item?.sha && !bySha.has(item.sha)) {
        bySha.set(item.sha, item);
      }
    }
  }

  const filtered = Array.from(bySha.values())
    .filter((item) =>
      matchesAuthorFields(
        [item?.author?.login, item?.commit?.author?.name, item?.commit?.author?.email],
        authors
      )
    )
    .sort((a, b) => getCommitDateMs(b) - getCommitDateMs(a));

  const fileMap = await fetchCommitFilesMap({
    items: filtered,
    getSha: (item) => item.sha,
    fetchDetailUrl: (sha) => `https://api.github.com/repos/${repo}/commits/${sha}`,
    headers,
    extractFiles: (detail) => (Array.isArray(detail?.files) ? detail.files.map((f) => f?.filename) : []),
    fetchImpl,
  });

  return filtered.map((item) => ({
    provider: "github",
    repo,
    sha: String(item.sha || "").slice(0, 7),
    message: String(item?.commit?.message || "").trim(),
    author: item?.author?.login || item?.commit?.author?.name || "unknown",
    date: item?.commit?.author?.date || item?.commit?.committer?.date || "",
    files: fileMap.get(item.sha) || [],
  }));
}

/** Fetches commits across all branches of configured GitHub repositories within `[sinceIso, untilIso]`. */
export function fetchGitHubCommits({
  token,
  repos = [],
  sinceIso,
  untilIso,
  authors = [],
  fetchImpl = fetch,
}) {
  return collectProviderResults(repos, "GitHub", (repo) =>
    fetchRepoCommits({ token, repo, sinceIso, untilIso, authors, fetchImpl })
  );
}
