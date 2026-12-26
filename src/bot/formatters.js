/**
 * @module bot/formatters
 * Barrel re-export for all Telegram keyboard builders and HTML message formatters.
 */

export {
  buildCancelKeyboard,
  buildDraftKeyboard,
  buildLeaveKeyboard,
  buildLeaveSimulationKeyboard,
  buildLocationRequestKeyboard,
  buildPickSimulationDateKeyboard,
  buildReminderKeyboard,
  buildRepoPickerKeyboard,
  buildSimulationKeyboard,
  buildStatsKeyboard,
  buildStatusActionKeyboard,
  buildUangSakuKeyboard,
} from "./keyboards.js";

export { escapeHtml, TELEGRAM_MAX_MESSAGE_LENGTH } from "./formatters/common.js";

export {
  formatDraftPreview,
  formatLeavePreview,
  formatReminderMessage,
  formatRepoPickerMessage,
  formatStatusMessage,
} from "./formatters/attendance.js";

export { formatStatsMessage, formatUangSakuMessage } from "./formatters/stipend.js";
