/**
 * @module bot/flows/shared
 * Shared cross-flow helpers: reply/edit navigation, participant context fetching,
 * `DRY_RUN` simulation guards, and period/stipend rate resolution.
 */

import { getAbsenceWarnings, getHome, getMe, getSurveys } from "../../monev/endpoints.js";
import { buildInternshipPeriods, findCurrentPeriod } from "../../monev/periods.js";
import { getTodayYmd } from "../../monev/validator.js";
import { escapeHtml } from "../formatters.js";

/** Edits an existing callback message when possible, falling back to `ctx.reply`. */
export async function replyOrEdit({ ctx, text, options = {}, preferEdit = false }) {
  if (preferEdit && ctx.callbackQuery?.message && typeof ctx.editMessageText === "function") {
    try {
      await ctx.editMessageText(text, options);
      return;
    } catch (err) {
      if (String(err?.description || err?.message || "").toLowerCase().includes("message is not modified")) {
        return;
      }
    }
  }
  await ctx.reply(text, options);
}

/** Fetches participant profile, today's home status, surveys, and optional warnings in parallel. */
export async function fetchParticipantContext({ monev, config, includeWarnings = true }) {
  const [me, home, surveys, warnings] = await Promise.all([
    getMe(monev),
    getHome(monev),
    getSurveys(monev),
    includeWarnings ? getAbsenceWarnings(monev) : Promise.resolve([]),
  ]);

  return {
    me,
    home,
    surveys,
    warnings,
    dateYmd: home?.date || getTodayYmd(new Date(), config.timezone),
    jobRole: me?.job_role || "Peserta Magang",
    company: me?.internship_company || "",
    participantId: me?.id || null,
  };
}

/** Handles ineligible attendance/leave states; offers dev simulation when `DRY_RUN=true`. */
export async function handleIneligibleFlow({
  ctx,
  store,
  eligibility,
  config,
  draftPayload,
  promptText,
  keyboard,
}) {
  if (!config.absen.dryRun) {
    await ctx.reply(`ℹ️ ${escapeHtml(eligibility.message)}`, { parse_mode: "HTML" });
    return;
  }

  await store.setDraft(ctx.chat.id, draftPayload);
  await ctx.reply(
    `ℹ️ ${escapeHtml(eligibility.message)}\n\n🧪 Karena <code>DRY_RUN=true</code>, ${promptText}`,
    { parse_mode: "HTML", reply_markup: keyboard }
  );
}

/** Retrieves or initializes a draft state for dev simulation when `DRY_RUN=true`. */
export async function getOrInitSimulationDraft({
  monev,
  store,
  config,
  chatId,
  step,
  pendingFields = {},
}) {
  const existing = await store.getDraft(chatId);
  if (existing?.date) return existing;

  const [me, home] = await Promise.all([getMe(monev), getHome(monev)]);
  return {
    step,
    date: home?.date || getTodayYmd(new Date(), config.timezone),
    jobRole: me?.job_role || "Peserta Magang",
    company: me?.internship_company || "",
    participantId: me?.id || null,
    isSimulation: true,
    ...pendingFields,
  };
}

/** Enforces `DRY_RUN=true` for simulation features; replies with a notice when disabled. */
export async function guardDryRunSimulation({ ctx, config, message, store = null }) {
  if (config.absen.dryRun) return true;
  if (store) await store.clearDraft(ctx.chat.id);
  await ctx.reply(message, { parse_mode: "HTML" });
  return false;
}

/** Resolves the active monthly stipend rate from store (`/setgaji`) or env config. */
export async function resolveMonthlyRate(store, config) {
  const stored = typeof store?.getUangSakuRate === "function" ? await store.getUangSakuRate() : null;
  if (stored && stored > 0) return stored;
  return config?.uangSakuRate && config.uangSakuRate > 0 ? config.uangSakuRate : null;
}

/** Resolves the requested period number or defaults to the current active period. */
export function resolveRequestedPeriod({ periods, todayYmd, requestedPeriodArg }) {
  if (!periods.length) {
    return { period: null, error: "Data periode magang tidak ditemukan pada profil peserta." };
  }

  const trimmed = String(requestedPeriodArg ?? "").trim();
  if (!trimmed) {
    return { period: findCurrentPeriod(periods, todayYmd), error: null };
  }

  const num = Number(trimmed);
  if (!Number.isInteger(num) || num < 1 || num > periods.length) {
    return {
      period: null,
      error: `Nomor periode tidak valid. Pilih angka antara 1 sampai ${periods.length}.`,
    };
  }

  return { period: periods[num - 1], error: null };
}

/** Loads participant context and resolves the target period for `/stats` and `/uangsaku`. */
export async function resolvePeriodContext({
  ctx,
  monev,
  store,
  config,
  periodArg,
  includeWarnings = false,
}) {
  const [participant, monthlyRate] = await Promise.all([
    fetchParticipantContext({ monev, config, includeWarnings }),
    resolveMonthlyRate(store, config),
  ]);

  const periods = buildInternshipPeriods(
    participant.me?.internship_start_date,
    participant.me?.internship_end_date
  );
  const { period, error } = resolveRequestedPeriod({
    periods,
    todayYmd: participant.dateYmd,
    requestedPeriodArg: periodArg,
  });

  if (error || !period) {
    await ctx.reply(`⚠️ ${escapeHtml(error || "Periode tidak ditemukan.")}`, { parse_mode: "HTML" });
    return null;
  }

  const scheduleId = participant.surveys.find((s) => s?.schedule_id)?.schedule_id || null;
  return { ...participant, monthlyRate, periods, period, scheduleId };
}
