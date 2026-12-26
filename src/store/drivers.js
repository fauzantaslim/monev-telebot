/**
 * @module store/drivers
 * Minimal KV drivers for Upstash Redis, in-memory (unit tests), and local JSON file (dev polling).
 */

import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { REDIS_KEYS } from "./factory.js";

const DEFAULT_LOCK_LEASE_MS = 15000;

const UNLOCK_LUA_SCRIPT = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createInProcessLock() {
  let lockOwner = null;
  return async (_key, fn) => {
    const owner = randomUUID();
    while (lockOwner !== null) {
      await sleep(20);
    }
    lockOwner = owner;
    try {
      return await fn();
    } finally {
      if (lockOwner === owner) lockOwner = null;
    }
  };
}

/** Driver backed by `@upstash/redis` with a Lua-script distributed lock. */
export function createRedisDriver(redis) {
  return {
    get: (key) => redis.get(key),
    set: (key, value, ttlSeconds) =>
      ttlSeconds ? redis.set(key, value, { ex: ttlSeconds }) : redis.set(key, value),
    del: (...keys) => redis.del(...keys),
    async setNx(key, value, ttlSeconds) {
      const result = await redis.set(key, value, { nx: true, ex: ttlSeconds });
      return result === "OK";
    },
    async withLock(key, fn, { leaseMs = DEFAULT_LOCK_LEASE_MS, waitMs = 12000, pollMs = 250 } = {}) {
      const ownerId = randomUUID();
      const deadline = Date.now() + waitMs;
      let acquired = false;

      while (Date.now() < deadline) {
        if ((await redis.set(key, ownerId, { nx: true, px: leaseMs })) === "OK") {
          acquired = true;
          break;
        }
        await sleep(pollMs);
      }

      if (!acquired) {
        throw new Error("Gagal mendapatkan lock refresh token Monev (terlalu banyak request bersamaan).");
      }

      try {
        return await fn();
      } finally {
        try {
          await redis.eval(UNLOCK_LUA_SCRIPT, [key], [ownerId]);
        } catch (err) {
          console.error("Failed to release refresh lock:", err?.message || err);
        }
      }
    },
  };
}

/** In-memory driver for unit tests. */
export function createMemoryDriver() {
  const map = new Map();

  const getEntryValue = (key) => {
    const entry = map.get(key);
    if (!entry) return null;
    if (entry.expiresAt && Date.now() > entry.expiresAt) {
      map.delete(key);
      return null;
    }
    return entry.value;
  };

  const setEntry = (key, value, ttlSeconds) => {
    map.set(key, {
      value,
      expiresAt: ttlSeconds ? Date.now() + ttlSeconds * 1000 : null,
    });
  };

  return {
    async get(key) {
      return getEntryValue(key);
    },
    async set(key, value, ttlSeconds) {
      setEntry(key, value, ttlSeconds);
    },
    async del(...keys) {
      for (const k of keys) map.delete(k);
    },
    async setNx(key, value, ttlSeconds) {
      if (getEntryValue(key) !== null) return false;
      setEntry(key, value, ttlSeconds);
      return true;
    },
    withLock: createInProcessLock(),
  };
}

/** Local JSON file driver (`.dev-session.json`) for `npm run dev` without Redis. */
export function createFileDriver(filePath, bootstrapToken = "") {
  const buildEmptyState = () => {
    const entries = {};
    if (bootstrapToken) {
      entries[REDIS_KEYS.REFRESH_TOKEN] = { value: bootstrapToken, expiresAt: null };
    }
    return { bootstrapToken: bootstrapToken || "", entries };
  };

  const readState = () => {
    if (!existsSync(filePath)) return buildEmptyState();
    try {
      const parsed = JSON.parse(readFileSync(filePath, "utf8"));
      if (bootstrapToken && parsed.bootstrapToken !== bootstrapToken) {
        return buildEmptyState();
      }
      if (parsed.entries && typeof parsed.entries === "object") {
        return { bootstrapToken: parsed.bootstrapToken || "", entries: parsed.entries };
      }
      // Transparent migration from legacy `.dev-session.json` schema
      const entries = {};
      if (parsed.refreshToken) {
        entries[REDIS_KEYS.REFRESH_TOKEN] = { value: parsed.refreshToken, expiresAt: null };
      }
      if (parsed.accessToken) {
        entries[REDIS_KEYS.ACCESS_TOKEN] = {
          value: parsed.accessToken,
          expiresAt: parsed.accessExpiresAt || null,
        };
      }
      if (parsed.uangSakuRate) {
        entries[REDIS_KEYS.UANG_SAKU_RATE] = {
          value: String(parsed.uangSakuRate),
          expiresAt: null,
        };
      }
      for (const [chatId, entry] of Object.entries(parsed.drafts || {})) {
        entries[REDIS_KEYS.draft(chatId)] = {
          value: JSON.stringify(entry.value),
          expiresAt: entry.expiresAt || null,
        };
      }
      for (const [chatId, entry] of Object.entries(parsed.locations || {})) {
        entries[REDIS_KEYS.locationOverride(chatId)] = {
          value: JSON.stringify(entry.value),
          expiresAt: entry.expiresAt || null,
        };
      }
      return { bootstrapToken: parsed.bootstrapToken || "", entries };
    } catch {
      return buildEmptyState();
    }
  };

  const writeState = (state) => {
    writeFileSync(filePath, JSON.stringify(state, null, 2), "utf8");
  };

  const getValid = (state, key) => {
    const entry = state.entries[key];
    if (!entry) return null;
    if (entry.expiresAt && Date.now() > entry.expiresAt) {
      delete state.entries[key];
      writeState(state);
      return null;
    }
    return entry.value;
  };

  return {
    async get(key) {
      return getValid(readState(), key);
    },
    async set(key, value, ttlSeconds) {
      const state = readState();
      state.entries[key] = {
        value,
        expiresAt: ttlSeconds ? Date.now() + ttlSeconds * 1000 : null,
      };
      writeState(state);
    },
    async del(...keys) {
      const state = readState();
      let changed = false;
      for (const k of keys) {
        if (k in state.entries) {
          delete state.entries[k];
          changed = true;
        }
      }
      if (changed) writeState(state);
    },
    async setNx(key, value, ttlSeconds) {
      const state = readState();
      if (getValid(state, key) !== null) return false;
      state.entries[key] = {
        value,
        expiresAt: ttlSeconds ? Date.now() + ttlSeconds * 1000 : null,
      };
      writeState(state);
      return true;
    },
    withLock: createInProcessLock(),
  };
}
