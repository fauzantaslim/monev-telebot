/**
 * @module git/shared
 * Shared helpers for GitHub & GitLab adapters (author filtering, file detail fetching, warning aggregation).
 */

export const MAX_FILE_DETAIL_COMMITS = 10;
export const MAX_FILES_PER_COMMIT = 15;
export const GIT_USER_AGENT = "maganghub-monev-telegram-bot";

/** Checks whether any author identity candidate matches the configured `authors` filter. */
export function matchesAuthorFields(candidates, authors) {
  if (!authors || authors.length === 0) return true;
  const needles = authors.map((a) => a.toLowerCase());
  const normalized = candidates.filter(Boolean).map((v) => String(v).toLowerCase());

  return normalized.some((candidate) =>
    needles.some((needle) => candidate === needle || candidate.includes(needle))
  );
}

/** Fetches JSON with a timeout; throws a concise error on non-2xx HTTP status. */
export async function fetchJsonWithTimeout(url, { headers, timeoutMs = 12000, fetchImpl = fetch, errorPrefix = "Git" }) {
  const res = await fetchImpl(url, {
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`${errorPrefix} HTTP ${res.status}: ${errText.slice(0, 140)}`);
  }
  return res.json();
}

/** Fetches changed file paths for up to `MAX_FILE_DETAIL_COMMITS` commits in parallel. */
export async function fetchCommitFilesMap({ items, getSha, fetchDetailUrl, headers, extractFiles, fetchImpl = fetch }) {
  const fileMap = new Map();
  await Promise.allSettled(
    items.slice(0, MAX_FILE_DETAIL_COMMITS).map(async (item) => {
      const sha = getSha(item);
      if (!sha) return;
      const res = await fetchImpl(fetchDetailUrl(sha), {
        headers,
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return;
      const detail = await res.json();
      fileMap.set(sha, extractFiles(detail).filter(Boolean).slice(0, MAX_FILES_PER_COMMIT));
    })
  );
  return fileMap;
}

/** Fetches commits across targets in parallel, isolating per-target errors as warnings. */
export async function collectProviderResults(targets, label, fetcher) {
  if (!targets.length) return { commits: [], warnings: [] };

  const results = await Promise.allSettled(targets.map(fetcher));
  const commits = [];
  const warnings = [];

  for (let i = 0; i < results.length; i++) {
    const result = results[i];
    if (result.status === "fulfilled") {
      commits.push(...result.value);
    } else {
      warnings.push(
        `Gagal mengambil commit ${label} (${targets[i]}): ${result.reason?.message || result.reason}`
      );
    }
  }

  return { commits, warnings };
}
