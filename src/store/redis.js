/**
 * @module store/redis
 * Application store facade (Upstash Redis for production, in-memory for tests,
 * and local JSON file for `npm run dev`).
 */

import { Redis } from "@upstash/redis";
import { assertRequired, getConfig } from "../config.js";
import { createFileDriver, createMemoryDriver, createRedisDriver } from "./drivers.js";
import { createStoreFromDriver, REDIS_KEYS } from "./factory.js";

export { REDIS_KEYS };

/** Creates a store adapter backed by `@upstash/redis` for Vercel serverless deployments. */
export function createRedisStore(redis) {
  return createStoreFromDriver(createRedisDriver(redis));
}

/** Creates an in-memory store for unit tests. */
export function createMemoryStore() {
  return createStoreFromDriver(createMemoryDriver());
}

/** Creates a local file-backed store for `npm run dev` without Redis. */
export function createFileStore(filePath, bootstrapToken = "") {
  return createStoreFromDriver(createFileDriver(filePath, bootstrapToken));
}

let cachedStore = null;

/** Returns the singleton Redis store configured from environment variables. */
export function getStore() {
  if (cachedStore) return cachedStore;
  const config = getConfig();
  const url = assertRequired(config.redis.url, "KV_REST_API_URL / UPSTASH_REDIS_REST_URL");
  const token = assertRequired(config.redis.token, "KV_REST_API_TOKEN / UPSTASH_REDIS_REST_TOKEN");
  cachedStore = createRedisStore(new Redis({ url, token }));
  return cachedStore;
}
