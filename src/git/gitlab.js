/**
 * @module git/gitlab
 * GitLab REST API v4 adapter for daily commits (supports self-hosted instances).
 */

import {
  collectProviderResults,
  fetchCommitFilesMap,
  fetchJsonWithTimeout,
  GIT_USER_AGENT,
  MAX_FILES_PER_COMMIT,
  matchesAuthorFields,
} from "./shared.js";

async function fetchProjectCommits({ token, baseUrl, project, sinceIso, untilIso, authors, fetchImpl }) {
  const encodedProject = encodeURIComponent(project);
  const headers = {
    Accept: "application/json",
    "User-Agent": GIT_USER_AGENT,
    ...(token ? { "PRIVATE-TOKEN": token } : {}),
  };

  const listUrl = new URL(`${baseUrl}/api/v4/projects/${encodedProject}/repository/commits`);
  listUrl.searchParams.set("since", sinceIso);
  listUrl.searchParams.set("until", untilIso);
  listUrl.searchParams.set("per_page", "30");
  listUrl.searchParams.set("all", "true");

  const items = await fetchJsonWithTimeout(listUrl, {
    headers,
    fetchImpl,
    errorPrefix: `GitLab ${project}`,
  });
  if (!Array.isArray(items)) return [];

  const filtered = items.filter((item) =>
    matchesAuthorFields([item?.author_name, item?.author_email], authors)
  );

  const fileMap = await fetchCommitFilesMap({
    items: filtered,
    getSha: (item) => item.id,
    fetchDetailUrl: (sha) =>
      `${baseUrl}/api/v4/projects/${encodedProject}/repository/commits/${sha}/diff?per_page=${MAX_FILES_PER_COMMIT}`,
    headers,
    extractFiles: (diffs) => (Array.isArray(diffs) ? diffs.map((d) => d?.new_path || d?.old_path) : []),
    fetchImpl,
  });

  return filtered.map((item) => ({
    provider: "gitlab",
    repo: project,
    sha: String(item.short_id || item.id || "").slice(0, 7),
    message: String(item?.message || item?.title || "").trim(),
    author: item?.author_name || "unknown",
    date: item?.committed_date || item?.created_at || "",
    files: fileMap.get(item.id) || [],
  }));
}

/** Fetches commits from configured GitLab projects within `[sinceIso, untilIso]`. */
export function fetchGitLabCommits({
  token,
  baseUrl = "https://gitlab.com",
  projects = [],
  sinceIso,
  untilIso,
  authors = [],
  fetchImpl = fetch,
}) {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  return collectProviderResults(projects, "GitLab", (project) =>
    fetchProjectCommits({ token, baseUrl: cleanBase, project, sinceIso, untilIso, authors, fetchImpl })
  );
}
