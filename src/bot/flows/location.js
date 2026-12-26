/**
 * @module bot/flows/location
 * Attendance coordinate management (Telegram WFH location pin, `.env` fallback, and override reset).
 */

import { formatDateId, getTodayYmd, validateDailyReport } from "../../monev/validator.js";
import { buildDraftKeyboard, buildLocationRequestKeyboard, escapeHtml, formatDraftPreview } from "../formatters.js";
import { isGitConfigured } from "../../git/index.js";
import { replyOrEdit } from "./shared.js";

/** Resolves active attendance coordinates: today's Telegram pin first, then `.env` defaults. */
export async function resolveAbsenLocation({ chatId, draftState = null, store, config }) {
  const targetDate = draftState?.date || getTodayYmd(new Date(), config.timezone);

  if (
    draftState?.location &&
    typeof draftState.location.latitude === "number" &&
    typeof draftState.location.longitude === "number"
  ) {
    return {
      latitude: draftState.location.latitude,
      longitude: draftState.location.longitude,
      source: "telegram",
    };
  }

  const override =
    typeof store?.getLocationOverride === "function" ? await store.getLocationOverride(chatId) : null;

  if (
    override &&
    (!override.date || override.date === targetDate) &&
    typeof override.latitude === "number" &&
    typeof override.longitude === "number"
  ) {
    return { latitude: override.latitude, longitude: override.longitude, source: "telegram" };
  }

  if (typeof config?.absen?.latitude === "number" && typeof config?.absen?.longitude === "number") {
    return { latitude: config.absen.latitude, longitude: config.absen.longitude, source: "default" };
  }

  return { latitude: undefined, longitude: undefined, source: "none" };
}

export function formatLocationLabel(loc) {
  if (loc.source === "telegram") {
    return `📍 Pin Telegram (${loc.latitude.toFixed(6)}, ${loc.longitude.toFixed(6)})`;
  }
  if (loc.source === "default") {
    return `🏢 Default kantor (${loc.latitude.toFixed(6)}, ${loc.longitude.toFixed(6)})`;
  }
  return "⚠️ Belum diset (kirim Location pin atau isi ABSEN_LATITUDE/LONGITUDE)";
}

/** Sends or updates the daily report draft preview along with the active location. */
export async function sendDraftPreview({ ctx, draftState, store, config, validation, preferEdit = false }) {
  const loc = await resolveAbsenLocation({ chatId: ctx.chat.id, draftState, store, config });
  const preview = formatDraftPreview({
    date: draftState.date,
    sourceLabel: draftState.sourceLabel || "Draft Laporan",
    commitsCount: draftState.commitsCount || 0,
    report: draftState.report,
    validation,
    locationLabel: formatLocationLabel(loc),
    dryRun: config.absen.dryRun,
  });

  await replyOrEdit({
    ctx,
    text: preview,
    preferEdit,
    options: {
      parse_mode: "HTML",
      reply_markup: buildDraftKeyboard({
        gitConfigured: isGitConfigured(config),
        hasLocationOverride: loc.source === "telegram",
      }),
    },
  });
}

/** Handles incoming Telegram location pins (`message:location`) for WFH / dynamic locations. */
export async function handleIncomingLocation({ ctx, store, config }) {
  const loc = ctx.message?.location;
  if (!loc || typeof loc.latitude !== "number" || typeof loc.longitude !== "number") return;

  const chatId = ctx.chat.id;
  const draftState = await store.getDraft(chatId);
  const targetDate = draftState?.date || getTodayYmd(new Date(), config.timezone);
  const point = { latitude: loc.latitude, longitude: loc.longitude, date: targetDate };

  if (typeof store.setLocationOverride === "function") {
    await store.setLocationOverride(chatId, point);
  }

  await ctx.reply(
    `📍 Lokasi hari ini (<code>${escapeHtml(formatDateId(targetDate))}</code>) diset ke:\n<code>${loc.latitude.toFixed(6)}, ${loc.longitude.toFixed(6)}</code>`,
    { parse_mode: "HTML", reply_markup: { remove_keyboard: true } }
  );

  if (draftState?.report) {
    const nextDraft = { ...draftState, step: "awaiting_confirm", location: point };
    await store.setDraft(chatId, nextDraft);
    await sendDraftPreview({
      ctx,
      draftState: nextDraft,
      store,
      config,
      validation: validateDailyReport(nextDraft.report),
    });
  } else {
    await ctx.reply("Lokasi WFH tersimpan. Jalankan /absen kapan pun Anda siap membuat laporan.");
  }
}

/** Prompts the user to share their Telegram location via the `requestLocation` button. */
export async function promptShareLocation({ ctx, store }) {
  const chatId = ctx.chat.id;
  const draftState = await store.getDraft(chatId);
  if (draftState) {
    await store.setDraft(chatId, { ...draftState, step: "awaiting_location" });
  }
  await ctx.reply(
    "📍 Tekan tombol <b>Kirim Lokasi Sekarang</b> di bawah (atau lampirkan Location manual lewat ikon 📎).\n<i>Fitur Share Location Telegram tersedia di chat pribadi HP/Desktop.</i>",
    { parse_mode: "HTML", reply_markup: buildLocationRequestKeyboard() }
  );
}

/** Resets the location override back to `.env` defaults and updates the draft preview. */
export async function resetLocationOverride({ ctx, store, config }) {
  const chatId = ctx.chat.id;
  if (typeof store.clearLocationOverride === "function") {
    await store.clearLocationOverride(chatId);
  }
  const draftState = await store.getDraft(chatId);
  if (!draftState?.report) {
    await ctx.reply("🔄 Override lokasi dihapus. Bot akan memakai koordinat default dari konfigurasi.", {
      reply_markup: { remove_keyboard: true },
    });
    return;
  }

  const nextDraft = { ...draftState, step: "awaiting_confirm", location: null };
  await store.setDraft(chatId, nextDraft);
  await sendDraftPreview({
    ctx,
    draftState: nextDraft,
    store,
    config,
    validation: validateDailyReport(nextDraft.report),
    preferEdit: true,
  });
}
