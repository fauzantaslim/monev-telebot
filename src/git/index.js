/**
 * @module git
 * Aggregates today's commits in the participant's timezone from GitHub and/or GitLab API
 * based on `GIT_PROVIDER` configuration.
 */

import { getConfig } from "../config.js";
import { getDateRangeInTimeZone } from "../monev/validator.js";
import { fetchGitHubCommits } from "./github.js";
import { fetchGitLabCommits } from "./gitlab.js";

const MAX_COMBINED_COMMITS = 40;

/**
 * Checks whether at least one Git provider (`github` / `gitlab`) is enabled with target repos/projects.
 * Returns `false` if `GIT_PROVIDER=none` or repo lists are empty (for non-IT participants).
 *
 * @param {import("../config.js").AppConfig} [config=getConfig()]
 * @returns {boolean}
 */
export function isGitConfigured(config = getConfig()) {
  const { provider, githubRepos, gitlabProjects } = config?.git || {};
  if (!provider || provider === "none") return false;
  const useGitHub = provider === "github" || provider === "both";
  const useGitLab = provider === "gitlab" || provider === "both";
  return (useGitHub && (githubRepos?.length || 0) > 0) || (useGitLab && (gitlabProjects?.length || 0) > 0);
}

/**
 * Groups normalized commits by provider and repository name.
 *
 * @param {Array<Record<string, any>>} [commits=[]]
 * @returns {Array<{ provider: string, repo: string, commits: Array<Record<string, any>> }>}
 */
export function groupCommitsByRepo(commits = []) {
  const groups = new Map();
  for (const commit of commits) {
    const provider = commit.provider || "git";
    const repo = commit.repo || "unknown";
    const key = `${provider}:${repo}`;
    if (!groups.has(key)) {
      groups.set(key, { provider, repo, commits: [] });
    }
    groups.get(key).commits.push(commit);
  }
  return Array.from(groups.values());
}

/**
 * Fetches today's commits for `dateYmd` (in `config.timezone`) from all active providers,
 * sorted newest-first (up to 40 commits), along with per-repository groupings.
 *
 * @param {{ dateYmd: string, config?: import("../config.js").AppConfig, fetchImpl?: typeof fetch }} params
 * @returns {Promise<{ commits: Array<Record<string, any>>, byRepo: Array<{ provider: string, repo: string, commits: Array<Record<string, any>> }>, warnings: string[], configured: boolean }>}
 */
export async function fetchTodayCommits({ dateYmd, config = getConfig(), fetchImpl = fetch }) {
  if (!isGitConfigured(config)) {
    return {
      commits: [],
      byRepo: [],
      warnings: [],
      configured: false,
    };
  }

  const { sinceIso, untilIso } = getDateRangeInTimeZone(dateYmd, config.timezone || "Asia/Jakarta");
  const { provider, githubToken, githubRepos, gitlabToken, gitlabBaseUrl, gitlabProjects, authors } =
    config.git;

  const useGitHub = provider === "github" || provider === "both";
  const useGitLab = provider === "gitlab" || provider === "both";

  const tasks = [];
  if (useGitHub && githubRepos.length > 0) {
    tasks.push(
      fetchGitHubCommits({
        token: githubToken,
        repos: githubRepos,
        sinceIso,
        untilIso,
        authors,
        fetchImpl,
      })
    );
  }
  if (useGitLab && gitlabProjects.length > 0) {
    tasks.push(
      fetchGitLabCommits({
        token: gitlabToken,
        baseUrl: gitlabBaseUrl,
        projects: gitlabProjects,
        sinceIso,
        untilIso,
        authors,
        fetchImpl,
      })
    );
  }

  const settled = await Promise.all(tasks);
  const commits = settled
    .flatMap((r) => r.commits)
    .sort((a, b) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime())
    .slice(0, MAX_COMBINED_COMMITS);
  const warnings = settled.flatMap((r) => r.warnings);

  return { commits, byRepo: groupCommitsByRepo(commits), warnings, configured: true };
}
