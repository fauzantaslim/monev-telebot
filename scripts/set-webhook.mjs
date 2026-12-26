/**
 * @module scripts/set-webhook
 * CLI utility to register, inspect, or delete the Telegram webhook
 * for Vercel deployments (`npm run webhook:set|info|delete`).
 */
import { Bot } from "grammy";
import { BOT_COMMANDS } from "../src/bot/index.js";
import { assertRequired, getConfig } from "../src/config.js";

const action = process.argv[2] || "info";
const config = getConfig();
const bot = new Bot(assertRequired(config.telegram.botToken, "TELEGRAM_BOT_TOKEN"));

if (action === "set") {
  const url = assertRequired(config.telegram.webhookUrl, "TELEGRAM_WEBHOOK_URL");
  const options = {};
  if (config.telegram.webhookSecret) {
    options.secret_token = config.telegram.webhookSecret;
  }
  await bot.api.setWebhook(url, options);
  await bot.api.setMyCommands(BOT_COMMANDS);
  console.log("Webhook berhasil diset ke:", url);
  console.log("Secret token aktif:", Boolean(config.telegram.webhookSecret));
  console.log("Menu suggestion command Telegram berhasil diperbarui.");
} else if (action === "delete") {
  await bot.api.deleteWebhook({ drop_pending_updates: false });
  console.log("Webhook dihapus.");
} else if (action === "info") {
  const info = await bot.api.getWebhookInfo();
  console.log(JSON.stringify(info, null, 2));
} else {
  console.error("Perintah tidak dikenal. Gunakan: set | info | delete");
  process.exit(1);
}
