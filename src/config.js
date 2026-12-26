/**
 * @module config
 * Loads and validates environment variables for Telegram, Upstash Redis,
 * MagangHub Monev, Google Gemini, and Git providers.
 */

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * @typedef {Object} AppConfig
 * @property {string} timezone - Participant IANA timezone (defaults to `Asia/Jakarta`).
 * @property {number|undefined} uangSakuRate - Optional monthly stipend/UMP/UMK rate (in IDR).
 * @property {{ botToken: string, allowedChatId: (number|undefined), webhookSecret: string, webhookUrl: string }} telegram
 * @property {{ url: string, token: string }} redis
 * @property {{ apiBase: string, origin: string, bootstrapRefreshToken: string }} monev
 * @property {{ apiKey: string, model: string }} gemini
 * @property {{ provider: string, githubToken: string, githubRepos: string[], gitlabToken: string, gitlabBaseUrl: string, gitlabProjects: string[], authors: string[] }} git
 * @property {{ latitude: (number|undefined), longitude: (number|undefined), dryRun: boolean }} absen
 */

let dotEnvLoaded = false;

/**
 * Loads `.env.local` and `.env` into `process.env` for local scripts/dev
 * without overriding already defined environment variables (e.g., on Vercel).
 *
 * @param {string} [cwd=process.cwd()]
 * @returns {void}
 */
export function loadLocalEnv(cwd = process.cwd()) {
  if (dotEnvLoaded) return;
  dotEnvLoaded = true;

  for (const filename of [".env.local", ".env"]) {
    const filePath = resolve(cwd, filename);
    if (!existsSync(filePath)) continue;

    const raw = readFileSync(filePath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx === -1) continue;

      const key = trimmed.slice(0, eqIdx).trim();
      let value = trimmed.slice(eqIdx + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }

      if (key && process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
  }
}

/** Splits a comma-separated string into a trimmed, non-empty array. */
function parseList(raw) {
  if (!raw) return [];
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

/** Parses an optional numeric env value; returns `undefined` if empty or invalid. */
function parseOptionalNumber(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return undefined;
  }
  const num = Number(raw);
  return Number.isFinite(num) ? num : undefined;
}

/** Resolves Upstash Redis REST credentials across direct and Vercel Marketplace env var names. */
function resolveRedisCredentials() {
  const directUrl = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const directToken = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (directUrl && directToken) {
    return { url: directUrl, token: directToken };
  }

  const kvUrl = process.env.KV_REST_API_URL?.trim();
  const kvToken = process.env.KV_REST_API_TOKEN?.trim();
  if (kvUrl && kvToken) {
    return { url: kvUrl, token: kvToken };
  }

  for (const [key, value] of Object.entries(process.env)) {
    if (!key.endsWith("_KV_REST_API_URL")) continue;
    const prefix = key.slice(0, -"_KV_REST_API_URL".length);
    const url = value?.trim();
    const token = process.env[`${prefix}_KV_REST_API_TOKEN`]?.trim();
    if (url && token) {
      return { url, token };
    }
  }

  return { url: directUrl || kvUrl || "", token: directToken || kvToken || "" };
}

/**
 * Returns the structured application configuration from `process.env`.
 *
 * @returns {AppConfig}
 */
export function getConfig() {
  loadLocalEnv();

  const allowedChatIdRaw = process.env.TELEGRAM_ALLOWED_CHAT_ID?.trim();
  const allowedChatId = allowedChatIdRaw ? Number(allowedChatIdRaw) : undefined;
  const rawRate = parseOptionalNumber(process.env.UANG_SAKU_RATE);

  return {
    timezone: process.env.TIMEZONE?.trim() || "Asia/Jakarta",
    uangSakuRate: rawRate && rawRate > 0 ? Math.floor(rawRate) : undefined,
    telegram: {
      botToken: process.env.TELEGRAM_BOT_TOKEN?.trim() || "",
      allowedChatId: Number.isSafeInteger(allowedChatId) ? allowedChatId : undefined,
      webhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET?.trim() || "",
      webhookUrl: process.env.TELEGRAM_WEBHOOK_URL?.trim() || "",
    },
    redis: resolveRedisCredentials(),
    monev: {
      apiBase: (
        process.env.MONEV_API_BASE?.trim() ||
        "https://monev-api.maganghub.kemnaker.go.id/api/v1"
      ).replace(/\/+$/, ""),
      origin: (
        process.env.MONEV_ORIGIN?.trim() ||
        "https://monev.maganghub.kemnaker.go.id"
      ).replace(/\/+$/, ""),
      bootstrapRefreshToken: process.env.MONEV_REFRESH_TOKEN?.trim() || "",
    },
    gemini: {
      apiKey: process.env.GEMINI_API_KEY?.trim() || "",
      model: process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite",
    },
    git: {
      provider: (process.env.GIT_PROVIDER?.trim() || "github").toLowerCase(),
      githubToken: process.env.GITHUB_TOKEN?.trim() || "",
      githubRepos: parseList(process.env.GITHUB_REPOS),
      gitlabToken: process.env.GITLAB_TOKEN?.trim() || "",
      gitlabBaseUrl: (
        process.env.GITLAB_BASE_URL?.trim() || "https://gitlab.com"
      ).replace(/\/+$/, ""),
      gitlabProjects: parseList(process.env.GITLAB_PROJECTS),
      authors: parseList(process.env.GIT_AUTHOR),
    },
    absen: {
      latitude: parseOptionalNumber(process.env.ABSEN_LATITUDE),
      longitude: parseOptionalNumber(process.env.ABSEN_LONGITUDE),
      dryRun: (process.env.DRY_RUN?.trim() || "").toLowerCase() === "true",
    },
  };
}

/**
 * Asserts that a required configuration value is present; throws if missing.
 *
 * @template T
 * @param {T} value
 * @param {string} envName
 * @returns {NonNullable<T>}
 */
export function assertRequired(value, envName) {
  if (!value) {
    throw new Error(`Environment variable ${envName} belum diisi.`);
  }
  return value;
}
