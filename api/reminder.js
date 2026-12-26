/**
 * @module api/reminder
 * Private scheduled function (Vercel Schedules `schedule/v1beta`) that sends
 * a daily attendance reminder to Telegram on working days if not yet submitted.
 */

import { handleSchedule } from "@vercel/schedules";
import { Bot } from "grammy";
import {
  buildReminderKeyboard,
  escapeHtml,
  formatReminderMessage,
} from "../src/bot/formatters.js";
import { assertRequired, getConfig } from "../src/config.js";
import { isGitConfigured } from "../src/git/index.js";
import { createMonevClient, MonevAuthExpiredError } from "../src/monev/client.js";
import { getAbsenceWarnings, getHome, getSurveys } from "../src/monev/endpoints.js";
import { evaluateAttendanceEligibility, formatDateId } from "../src/monev/validator.js";
import { getStore } from "../src/store/redis.js";

/** Checks today's attendance eligibility and sends a Telegram reminder if needed. */
export async function runReminderJob({
  executionId = null,
  config = getConfig(),
  store = getStore(),
  monev = null,
  botApi = null,
} = {}) {
  const claimed = await store.claimScheduleExecution(executionId);
  if (!claimed) {
    console.log(`Schedule execution ${executionId} already processed; skipping.`);
    return { status: "skipped_duplicate" };
  }

  const chatId = assertRequired(config.telegram.allowedChatId, "TELEGRAM_ALLOWED_CHAT_ID");
  const api =
    botApi || new Bot(assertRequired(config.telegram.botToken, "TELEGRAM_BOT_TOKEN")).api;
  const monevClient = monev || createMonevClient({ store, config });

  try {
    const [home, surveys, warnings] = await Promise.all([
      getHome(monevClient),
      getSurveys(monevClient),
      getAbsenceWarnings(monevClient),
    ]);

    const eligibility = evaluateAttendanceEligibility({ home, surveys, warnings });

    if (eligibility.reasonCode === "SURVEY_BLOCKED") {
      await api.sendMessage(
        chatId,
        `🚧 <b>Reminder Absen (${escapeHtml(formatDateId(home.date))})</b>\n${escapeHtml(eligibility.message)}`,
        { parse_mode: "HTML" }
      );
      return { status: "sent_survey_blocked", date: home.date };
    }

    if (!eligibility.canSubmit) {
      console.log(`Reminder skipped (${eligibility.reasonCode}) for ${home?.date || "unknown"}`);
      return { status: "skipped", reason: eligibility.reasonCode, date: home?.date };
    }

    const message = formatReminderMessage({
      date: home.date,
      activeWarnings: eligibility.activeWarnings,
      gitConfigured: isGitConfigured(config),
    });

    await api.sendMessage(chatId, message, {
      parse_mode: "HTML",
      reply_markup: buildReminderKeyboard(),
    });

    return { status: "sent_reminder", date: home.date };
  } catch (err) {
    if (err instanceof MonevAuthExpiredError) {
      await api.sendMessage(
        chatId,
        `🔐 <b>Reminder Gagal — Sesi Monev Berakhir</b>\n${escapeHtml(err.message)}`,
        { parse_mode: "HTML" }
      );
      return { status: "sent_auth_expired" };
    }
    console.error("Reminder schedule error:", err?.message || err);
    throw err;
  }
}

/** Private function entry point for Vercel Schedules (`POST /api/reminder`). */
export const POST = handleSchedule(async (metadata) => {
  console.log(
    `Running schedule ${metadata.name} (${metadata.executionId}) scheduledAt=${metadata.scheduledAt.toISOString()}`
  );
  await runReminderJob({ executionId: metadata.executionId });
});
