/**
 * @module api/webhook
 * Vercel Serverless Function for receiving Telegram webhook updates
 * via grammY's `"std/http"` adapter with `secretToken` validation.
 */

import { webhookCallback } from "grammy";
import { createBot } from "../src/bot/index.js";
import { getConfig } from "../src/config.js";

/** @type {((request: Request) => Promise<Response>)|null} */
let cachedHandler = null;

/**
 * Initializes and caches the grammY webhook handler for reuse
 * across requests on the same Fluid Compute instance.
 *
 * @returns {(request: Request) => Promise<Response>}
 */
function getWebhookHandler() {
  if (cachedHandler) return cachedHandler;
  const config = getConfig();
  const { bot } = createBot({ config });
  const options = {
    onTimeout: "return",
    timeoutMilliseconds: 25000,
  };
  if (config.telegram.webhookSecret) {
    options.secretToken = config.telegram.webhookSecret;
  }
  cachedHandler = webhookCallback(bot, "std/http", options);
  return cachedHandler;
}

/**
 * Simple healthcheck endpoint (`GET /api/webhook`).
 * @returns {Promise<Response>}
 */
export async function GET() {
  return Response.json({ ok: true, service: "maganghub-monev-telegram-bot" });
}

/**
 * Telegram webhook update receiver endpoint (`POST /api/webhook`).
 *
 * @param {Request} request
 * @returns {Promise<Response>}
 */
export async function POST(request) {
  try {
    const handler = getWebhookHandler();
    return await handler(request);
  } catch (err) {
    console.error("Webhook handler error:", err?.message || err);
    return Response.json({ ok: false, error: "Internal Server Error" }, { status: 500 });
  }
}
