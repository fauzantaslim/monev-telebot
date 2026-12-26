/**
 * @module bot/formatters/common
 * Safe (HTML-escaped) Telegram formatting primitives and shared message helpers.
 */

import { formatDateId } from "../../utils/date.js";

/** Maximum Telegram text message length (4096 characters). */
export const TELEGRAM_MAX_MESSAGE_LENGTH = 4096;

/** Escapes special HTML characters for safe `parse_mode: "HTML"` messages. */
export function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** Truncates plain text exceeding `maxChars` with a concise suffix. */
export function truncatePlainText(text, maxChars) {
  const str = String(text ?? "");
  if (str.length <= maxChars) return str;
  const suffix = " ...[ringkas]";
  return `${str.slice(0, Math.max(0, maxChars - suffix.length)).trimEnd()}${suffix}`;
}

/** Renders absence warning bullets in Telegram HTML format. */
export function formatWarningLines(warnings = [], { includePeriod = false } = {}) {
  return warnings.map((w) => {
    const periodNote = includePeriod
      ? ` (${escapeHtml(formatDateId(w.period_start))} s.d. ${escapeHtml(formatDateId(w.period_end))})`
      : "";
    return `• ${escapeHtml(w.rule || "WARNING")}: ${escapeHtml(w.absent_days ?? "-")} hari${periodNote}`;
  });
}
