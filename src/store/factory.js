/**
 * @module store/factory
 * Single implementation for all domain store operations built on a minimal KV driver.
 */

export const REDIS_KEYS = {
  REFRESH_TOKEN: "monev:refresh_token",
  ACCESS_TOKEN: "monev:access_token",
  REFRESH_LOCK: "monev:refresh_lock",
  UANG_SAKU_RATE: "config:uang_saku_rate",
  draft: (chatId) => `tg:draft:${chatId}`,
  locationOverride: (chatId) => `tg:location:${chatId}`,
  scheduleExec: (executionId) => `schedule:exec:${executionId}`,
};

const TTL = {
  ACCESS_TOKEN: 19800,
  DRAFT: 86400,
  LOCATION: 43200,
  SCHEDULE_EXEC: 86400,
};

function parseJsonSafe(value) {
  if (!value) return null;
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function normalizePositiveInt(value) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : null;
}

/**
 * Builds a complete store instance from a minimal KV driver (`get`, `set`, `del`, `setNx`, `withLock`).
 */
export function createStoreFromDriver(driver) {
  return {
    async getRefreshToken() {
      const value = await driver.get(REDIS_KEYS.REFRESH_TOKEN);
      return typeof value === "string" && value.length > 0 ? value : null;
    },

    async setRefreshToken(token) {
      await driver.set(REDIS_KEYS.REFRESH_TOKEN, token);
    },

    async clearTokens() {
      await driver.del(REDIS_KEYS.REFRESH_TOKEN, REDIS_KEYS.ACCESS_TOKEN);
    },

    async getAccessToken() {
      const value = await driver.get(REDIS_KEYS.ACCESS_TOKEN);
      return typeof value === "string" && value.length > 0 ? value : null;
    },

    async setAccessToken(token, ttlSeconds = TTL.ACCESS_TOKEN) {
      await driver.set(REDIS_KEYS.ACCESS_TOKEN, token, ttlSeconds);
    },

    async clearAccessToken() {
      await driver.del(REDIS_KEYS.ACCESS_TOKEN);
    },

    withRefreshLock(fn, options) {
      return driver.withLock(REDIS_KEYS.REFRESH_LOCK, fn, options);
    },

    async getDraft(chatId) {
      return parseJsonSafe(await driver.get(REDIS_KEYS.draft(chatId)));
    },

    async setDraft(chatId, draft, ttlSeconds = TTL.DRAFT) {
      await driver.set(REDIS_KEYS.draft(chatId), JSON.stringify(draft), ttlSeconds);
    },

    async clearDraft(chatId) {
      await driver.del(REDIS_KEYS.draft(chatId));
    },

    async claimScheduleExecution(executionId, ttlSeconds = TTL.SCHEDULE_EXEC) {
      if (!executionId) return true;
      return driver.setNx(REDIS_KEYS.scheduleExec(executionId), "1", ttlSeconds);
    },

    async getUangSakuRate() {
      return normalizePositiveInt(await driver.get(REDIS_KEYS.UANG_SAKU_RATE));
    },

    async setUangSakuRate(rate) {
      const normalized = normalizePositiveInt(rate);
      if (!normalized) {
        await driver.del(REDIS_KEYS.UANG_SAKU_RATE);
        return;
      }
      await driver.set(REDIS_KEYS.UANG_SAKU_RATE, String(normalized));
    },

    async getLocationOverride(chatId) {
      return parseJsonSafe(await driver.get(REDIS_KEYS.locationOverride(chatId)));
    },

    async setLocationOverride(chatId, loc, ttlSeconds = TTL.LOCATION) {
      await driver.set(REDIS_KEYS.locationOverride(chatId), JSON.stringify(loc), ttlSeconds);
    },

    async clearLocationOverride(chatId) {
      await driver.del(REDIS_KEYS.locationOverride(chatId));
    },
  };
}
