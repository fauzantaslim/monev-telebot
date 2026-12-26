/**
 * @module bot
 * Initializes the grammY `Bot` instance, `TELEGRAM_ALLOWED_CHAT_ID` whitelist middleware,
 * centralized error boundary, command/callback registrations, and free-text step dispatch.
 */

import { Bot } from "grammy";
import { assertRequired, getConfig } from "../config.js";
import { isGitConfigured } from "../git/index.js";
import { createMonevClient, MonevApiError, MonevAuthExpiredError } from "../monev/client.js";
import { formatDateId } from "../monev/validator.js";
import { getStore } from "../store/redis.js";
import {
  applyRefreshTokenUpdate,
  handleIncomingLocation,
  handleLeaveReasonInput,
  handleLeaveRevisionInput,
  handleManualNoteInput,
  handleRepoSelection,
  handleRevisionInput,
  handleSetGajiCommand,
  handleSetTokenCommand,
  handleSimulationDateInput,
  promptShareLocation,
  promptSimulationDate,
  resetLocationOverride,
  runStatsFlow,
  runStatusCheck,
  runUangSakuFlow,
  startAbsenFlow,
  startLeaveFlow,
  startSimulatedAbsenFlow,
  startSimulatedLeaveFlow,
  submitConfirmedAbsen,
  submitConfirmedLeave,
} from "./flows.js";
import { buildCancelKeyboard, escapeHtml } from "./formatters.js";

/** Official bot commands registered for Telegram's `/` command menu (`setMyCommands`). */
export const BOT_COMMANDS = [
  { command: "status", description: "Cek status absen, peringatan, & revisi mentor" },
  { command: "stats", description: "Dashboard statistik kehadiran & progres magang" },
  { command: "uangsaku", description: "Rasio hari dibayar, estimasi uang saku, & blocker" },
  { command: "absen", description: "Buat draft laporan & kirim absen hari ini" },
  { command: "manual", description: "Input catatan kegiatan manual untuk disusun" },
  { command: "izin", description: "Ajukan izin tidak hadir (ON_LEAVE)" },
  { command: "setgaji", description: "Atur tarif bulanan UMP/UMK untuk estimasi uang saku" },
  { command: "settoken", description: "Perbarui cookie monev_refresh_token" },
  { command: "batal", description: "Batalkan draft laporan yang sedang berjalan" },
  { command: "help", description: "Tampilkan panduan perintah bot" },
];

/** Formats API/auth/system errors into a user-safe HTML message without leaking tokens. */
export function formatErrorForUser(err) {
  if (err instanceof MonevAuthExpiredError) {
    return `🔐 <b>Sesi Monev berakhir</b>\n${escapeHtml(err.message)}`;
  }
  if (err instanceof MonevApiError) {
    const ref = err.requestId ? `\nRef ID: <code>${escapeHtml(err.requestId)}</code>` : "";
    return `❌ <b>Error Monev (HTTP ${err.status})</b>\n${escapeHtml(err.message)}${ref}`;
  }
  return `❌ <b>Terjadi kesalahan:</b>\n${escapeHtml(err?.message || "Unknown error")}`;
}

function buildHelpMessage(config) {
  const dryTag = config.absen.dryRun ? "\n🧪 <i>Mode saat ini: DRY_RUN=true (simulasi)</i>" : "";
  const absenDesc = isGitConfigured(config)
    ? "• /absen [catatan] — Cek commit Git (atau pakai catatan langsung) → susun laporan → preview & kirim"
    : "• /absen [catatan] — Ceritakan kegiatan hari ini → susun laporan → preview & kirim";

  return [
    "<b>👋 Bot Absen & Laporan MagangHub Monev</b>",
    "",
    "Perintah yang tersedia:",
    "• /status — Cek status hari ini, peringatan absen, & revisi mentor",
    "• /stats [periode] — Dashboard statistik kehadiran, kuota izin, & progres magang",
    "• /uangsaku [periode] — Rasio hari dibayar, estimasi uang saku, & tanggal pending mentor",
    "• /setgaji &lt;nominal&gt; — Atur tarif UMP/UMK bulanan untuk hitungan otomatis",
    absenDesc,
    "• /manual — Langsung input catatan kegiatan manual untuk disusun menjadi laporan",
    "• /izin &lt;alasan&gt; — Ajukan izin (ON_LEAVE) dengan konfirmasi",
    "• /settoken &lt;cookie&gt; — Perbarui cookie <code>monev_refresh_token</code> di Redis",
    "• /batal — Batalkan draft laporan yang sedang berjalan",
    dryTag,
  ].join("\n");
}

function registerCallback(composer, pattern, ackText, handler) {
  composer.callbackQuery(pattern, async (ctx) => {
    const ack = typeof ackText === "function" ? ackText(ctx) : ackText;
    await ctx.answerCallbackQuery(ack);
    await handler(ctx);
  });
}

async function promptDraftStepInput({ ctx, store, requiredField, emptyHint, nextStep, promptMessage, onFallback }) {
  const draftState = await store.getDraft(ctx.chat.id);
  if (!draftState || !draftState[requiredField]) {
    if (onFallback) {
      await onFallback();
    } else {
      await ctx.reply(emptyHint);
    }
    return;
  }

  await store.setDraft(ctx.chat.id, { ...draftState, step: nextStep });
  await ctx.reply(promptMessage(draftState), {
    parse_mode: "HTML",
    reply_markup: buildCancelKeyboard(),
  });
}

/** Creates and configures the grammY `Bot` instance with all command and callback handlers. */
export function createBot({ config = getConfig(), store = getStore(), monev = null } = {}) {
  const token = assertRequired(config.telegram.botToken, "TELEGRAM_BOT_TOKEN");
  const bot = new Bot(token);
  const monevClient = monev || createMonevClient({ store, config });

  bot.use(async (ctx, next) => {
    const allowed = config.telegram.allowedChatId;
    const chatId = ctx.chat?.id;
    if (!allowed) {
      console.warn("TELEGRAM_ALLOWED_CHAT_ID belum diset; menolak akses demi keamanan.");
      if (chatId) {
        await ctx.reply(
          `⚠️ Bot belum dikonfigurasi. Tambahkan <code>TELEGRAM_ALLOWED_CHAT_ID=${chatId}</code> di environment variable.`,
          { parse_mode: "HTML" }
        );
      }
      return;
    }
    if (chatId !== allowed) {
      console.warn(`Akses ditolak dari chat_id tidak dikenal: ${chatId}`);
      return;
    }
    await next();
  });

  const safe = bot.errorBoundary(async (err) => {
    console.error("Bot handler error:", err?.error?.message || err?.message || err);
    await err.ctx?.reply?.(formatErrorForUser(err.error), { parse_mode: "HTML" }).catch(() => {});
  });

  safe.command(["start", "help"], (ctx) =>
    ctx.reply(buildHelpMessage(config), { parse_mode: "HTML" })
  );
  safe.command("status", (ctx) => runStatusCheck({ ctx, monev: monevClient, config }));
  safe.command("stats", (ctx) =>
    runStatsFlow({ ctx, monev: monevClient, store, config, periodArg: ctx.match })
  );
  safe.command("uangsaku", (ctx) =>
    runUangSakuFlow({ ctx, monev: monevClient, store, config, periodArg: ctx.match })
  );
  safe.command("setgaji", (ctx) => handleSetGajiCommand({ ctx, store, config }));
  safe.command("settoken", (ctx) =>
    handleSetTokenCommand({ ctx, monev: monevClient, store, config })
  );
  safe.command("absen", (ctx) =>
    startAbsenFlow({ ctx, monev: monevClient, store, config, forceManual: false, initialNote: ctx.match })
  );
  safe.command("manual", (ctx) =>
    startAbsenFlow({ ctx, monev: monevClient, store, config, forceManual: true })
  );
  safe.command("izin", (ctx) =>
    startLeaveFlow({ ctx, reason: ctx.match, monev: monevClient, store, config })
  );
  safe.command("batal", async (ctx) => {
    await store.clearDraft(ctx.chat.id);
    await ctx.reply("🗑️ Draft laporan aktif dibatalkan.", { reply_markup: { remove_keyboard: true } });
  });

  registerCallback(safe, "status:check", "Mengecek status...", (ctx) =>
    runStatusCheck({ ctx, monev: monevClient, config })
  );
  registerCallback(safe, /^stats:period:(\d+)$/, (ctx) => `Memuat statistik Periode ${ctx.match[1]}...`, (ctx) =>
    runStatsFlow({ ctx, monev: monevClient, store, config, periodArg: ctx.match[1], preferEdit: true })
  );
  registerCallback(safe, /^uangsaku:period:(\d+)$/, (ctx) => `Memuat uang saku Periode ${ctx.match[1]}...`, (ctx) =>
    runUangSakuFlow({ ctx, monev: monevClient, store, config, periodArg: ctx.match[1], preferEdit: true })
  );
  registerCallback(safe, "absen:start", "Memulai pembuatan laporan...", (ctx) =>
    startAbsenFlow({ ctx, monev: monevClient, store, config, forceManual: false })
  );
  registerCallback(
    safe,
    /^absen:simulate:(git|manual|note|pickdate)$/,
    (ctx) => (ctx.match[1] === "pickdate" ? "Pilih tanggal simulasi..." : "Menjalankan simulasi dev..."),
    (ctx) =>
      ctx.match[1] === "pickdate"
        ? promptSimulationDate({ ctx, store, config })
        : startSimulatedAbsenFlow({ ctx, monev: monevClient, store, config, mode: ctx.match[1] })
  );
  registerCallback(safe, "absen:submit", "Memproses pengiriman...", (ctx) =>
    submitConfirmedAbsen({ ctx, monev: monevClient, store, config })
  );
  registerCallback(safe, /^absen:repo:(all|\d+)$/, "Menyusun laporan...", (ctx) =>
    handleRepoSelection({ ctx, choiceKey: ctx.match[1], store, config })
  );
  registerCallback(safe, "absen:revise", undefined, (ctx) =>
    promptDraftStepInput({
      ctx,
      store,
      requiredField: "report",
      emptyHint: "ℹ️ Tidak ada draft aktif. Jalankan /absen terlebih dahulu.",
      nextStep: "awaiting_revision_note",
      promptMessage: () =>
        '✏️ Balas pesan ini dengan instruksi revisi yang Anda inginkan (misal: <i>"tambahkan bahwa saya juga diskusi dengan mentor soal skema DB"</i>).',
    })
  );
  registerCallback(safe, "absen:manual", undefined, (ctx) =>
    promptDraftStepInput({
      ctx,
      store,
      requiredField: "date",
      nextStep: "awaiting_manual_input",
      promptMessage: (d) =>
        `📝 Balas pesan ini dengan catatan kegiatan Anda hari ini (<b>${escapeHtml(formatDateId(d.date))}</b>).`,
      onFallback: () => startAbsenFlow({ ctx, monev: monevClient, store, config, forceManual: true }),
    })
  );
  registerCallback(safe, "absen:location", undefined, (ctx) => promptShareLocation({ ctx, store }));
  registerCallback(safe, "absen:location:reset", "Mengembalikan ke lokasi default...", (ctx) =>
    resetLocationOverride({ ctx, store, config })
  );
  registerCallback(safe, "absen:cancel", "Dibatalkan", async (ctx) => {
    await store.clearDraft(ctx.chat.id);
    await ctx.reply("🗑️ Draft laporan dibatalkan.", { reply_markup: { remove_keyboard: true } });
  });
  registerCallback(safe, "izin:submit", "Memproses izin...", (ctx) =>
    submitConfirmedLeave({ ctx, monev: monevClient, store, config })
  );
  registerCallback(safe, /^izin:simulate:(manual|note)$/, "Menjalankan simulasi izin...", (ctx) =>
    startSimulatedLeaveFlow({ ctx, monev: monevClient, store, config, mode: ctx.match[1] })
  );
  registerCallback(safe, "izin:revise", undefined, (ctx) =>
    promptDraftStepInput({
      ctx,
      store,
      requiredField: "leaveReason",
      emptyHint: "ℹ️ Tidak ada draft izin aktif. Jalankan /izin terlebih dahulu.",
      nextStep: "awaiting_leave_revision",
      promptMessage: () =>
        '✏️ Balas pesan ini dengan arahan revisi alasan izin Anda (misal: <i>"buat lebih ringkas"</i> atau <i>"tambahkan bahwa sudah koordinasi dengan mentor"</i>).',
    })
  );
  registerCallback(safe, "izin:manual", undefined, (ctx) =>
    promptDraftStepInput({
      ctx,
      store,
      requiredField: "date",
      nextStep: "awaiting_leave_input",
      promptMessage: (d) =>
        `📝 Balas pesan ini dengan alasan izin Anda untuk <b>${escapeHtml(formatDateId(d.date))}</b>.`,
      onFallback: () => startLeaveFlow({ ctx, reason: "", monev: monevClient, store, config }),
    })
  );

  safe.on("message:location", (ctx) => handleIncomingLocation({ ctx, store, config }));

  const textStepHandlers = {
    awaiting_refresh_token: async ({ ctx, text }) => {
      await ctx.deleteMessage().catch(() => {});
      await applyRefreshTokenUpdate({ ctx, monev: monevClient, store, rawToken: text });
    },
    awaiting_simulation_date: ({ ctx, text, draftState }) =>
      handleSimulationDateInput({ ctx, dateText: text, draftState, monev: monevClient, store, config }),
    awaiting_manual_input: ({ ctx, text, draftState }) =>
      handleManualNoteInput({ ctx, note: text, draftState, store, config }),
    awaiting_revision_note: ({ ctx, text, draftState }) =>
      handleRevisionInput({ ctx, revisionNote: text, draftState, store, config }),
    awaiting_leave_input: ({ ctx, text, draftState }) =>
      handleLeaveReasonInput({ ctx, reason: text, draftState, store, config }),
    awaiting_leave_revision: ({ ctx, text, draftState }) =>
      handleLeaveRevisionInput({ ctx, revisionNote: text, draftState, store, config }),
    awaiting_location: ({ ctx }) =>
      ctx.reply(
        "📍 Kirimkan pin <b>Location</b> Telegram (pakai tombol di bawah atau ikon 📎 → Location), atau kirim /batal.",
        { parse_mode: "HTML" }
      ),
    awaiting_repo_choice: ({ ctx }) =>
      ctx.reply(
        "📦 Pilih salah satu tombol repo di atas (atau <b>Gabung Semua Repo</b>), tekan <b>Input Manual</b>, atau kirim /batal.",
        { parse_mode: "HTML" }
      ),
  };

  safe.on("message:text", async (ctx) => {
    const text = ctx.message.text.trim();
    if (!text || text.startsWith("/")) return;

    const draftState = await store.getDraft(ctx.chat.id);
    if (!draftState) {
      await ctx.reply("Gunakan /absen untuk membuat laporan harian atau /status untuk cek status hari ini.");
      return;
    }

    const handler = textStepHandlers[draftState.step];
    if (handler) {
      await handler({ ctx, text, draftState });
      return;
    }
    await ctx.reply("Draft laporan sudah siap. Gunakan tombol di atas atau kirim /batal untuk mengulang.");
  });

  bot.catch((err) => {
    console.error("Unhandled grammY error:", err?.error?.message || err?.message || err);
  });

  return { bot, monev: monevClient, store };
}
