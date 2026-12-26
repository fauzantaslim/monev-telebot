/**
 * @module scripts/dev-polling
 * Local development runner using Telegram long-polling (`npm run dev`).
 */
import { resolve } from "node:path";
import { BOT_COMMANDS, createBot } from "../src/bot/index.js";
import { getConfig } from "../src/config.js";
import { createFileStore, getStore } from "../src/store/redis.js";

const config = getConfig();

const useRedis = Boolean(config.redis.url && config.redis.token);
const store = useRedis
  ? getStore()
  : createFileStore(resolve(process.cwd(), ".dev-session.json"), config.monev.bootstrapRefreshToken);

console.log(
  useRedis
    ? "Storage: Upstash Redis"
    : "Storage: File lokal (.dev-session.json) — token hasil rotasi tersimpan antar-restart."
);

const { bot } = createBot({ config, store });

await bot.api.deleteWebhook({ drop_pending_updates: false });
await bot.api.setMyCommands(BOT_COMMANDS).catch((err) => {
  console.warn("Gagal sinkronisasi daftar command Telegram:", err?.message || err);
});
console.log(`Bot lokal berjalan (DRY_RUN=${config.absen.dryRun}). Tekan Ctrl+C untuk berhenti.`);

process.once("SIGINT", () => bot.stop());
process.once("SIGTERM", () => bot.stop());

await bot.start();
