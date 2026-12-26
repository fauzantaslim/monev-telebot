/**
 * @module bot/formatters/attendance
 * Telegram HTML templates for draft previews, leave previews, daily status, and reminders.
 */

import { MIN_REPORT_FIELD_LENGTH } from "../../monev/validator.js";
import { formatDateId } from "../../utils/date.js";
import { escapeHtml, formatWarningLines, TELEGRAM_MAX_MESSAGE_LENGTH, truncatePlainText } from "./common.js";

const STATUS_EMOJIS = {
  READY: "🟡",
  ALREADY_FILLED: "✅",
  OFF_DAY: "🗓️",
  SURVEY_BLOCKED: "🚧",
  INACTIVE_INTERNSHIP: "⛔",
  HOME_UNAVAILABLE: "⚠️",
};

/** Formats the 3-field daily report preview while enforcing Telegram's 4096-character limit. */
export function formatDraftPreview({
  date,
  sourceLabel,
  commitsCount = 0,
  report,
  validation,
  locationLabel = null,
  dryRun = false,
}) {
  const renderWithFieldCap = (maxFieldChars = Infinity, truncatedNote = false) => {
    const lines = [
      `<b>📋 Preview Laporan Harian (${escapeHtml(formatDateId(date))})</b>`,
      `Sumber: ${escapeHtml(sourceLabel)}${commitsCount > 0 ? ` (${commitsCount} commit)` : ""}`,
    ];

    if (locationLabel) lines.push(`Lokasi: ${escapeHtml(locationLabel)}`);
    if (dryRun) {
      lines.push("<i>⚠️ Mode DRY_RUN aktif: tombol Kirim tidak akan mem-POST data nyata ke Monev.</i>");
    }

    lines.push(
      "",
      `<b>1. Uraian Aktivitas</b> (${report.activity_log.length} karakter)`,
      escapeHtml(truncatePlainText(report.activity_log, maxFieldChars)),
      "",
      `<b>2. Pembelajaran yang Diperoleh</b> (${report.lesson_learned.length} karakter)`,
      escapeHtml(truncatePlainText(report.lesson_learned, maxFieldChars)),
      "",
      `<b>3. Kendala yang Dialami</b> (${report.obstacles.length} karakter)`,
      escapeHtml(truncatePlainText(report.obstacles, maxFieldChars))
    );

    if (truncatedNote) {
      lines.push(
        "",
        "<i>⚠️ Teks preview diringkas agar muat batas 4096 karakter Telegram; isi lengkap tetap tersimpan untuk dikirim.</i>"
      );
    }

    if (!validation.valid) {
      lines.push(
        "",
        `<b>⚠️ Validasi belum terpenuhi (min. ${MIN_REPORT_FIELD_LENGTH} karakter/field):</b>`,
        ...validation.errors.map((e) => `• ${escapeHtml(e)}`),
        "Tekan <b>Revisi Draft</b> untuk memperpanjang teks."
      );
    } else {
      lines.push("", "Semua field memenuhi syarat minimal 100 karakter. Pilih aksi di bawah:");
    }

    return lines.join("\n");
  };

  let output = renderWithFieldCap(Infinity, false);
  if (output.length <= TELEGRAM_MAX_MESSAGE_LENGTH) return output;

  for (const cap of [950, 700, 500, 320, 180]) {
    output = renderWithFieldCap(cap, true);
    if (output.length <= TELEGRAM_MAX_MESSAGE_LENGTH) return output;
  }
  return `${output.slice(0, TELEGRAM_MAX_MESSAGE_LENGTH - 3)}...`;
}

/** Formats the leave request (`ON_LEAVE`) preview before submission to Monev. */
export function formatLeavePreview({ date, leaveReason, dryRun = false, isRevision = false }) {
  const text = String(leaveReason || "").trim();
  const titleTag = isRevision ? " (Revisi)" : "";
  const lines = [
    `<b>📝 Preview Pengajuan Izin${titleTag} (${escapeHtml(formatDateId(date))})</b>`,
    "Status: <code>ON_LEAVE</code> (Tidak Hadir Dengan Keterangan)",
  ];

  if (dryRun) {
    lines.push("<i>⚠️ Mode DRY_RUN aktif: tombol Kirim tidak akan mem-POST data nyata ke Monev.</i>");
  }

  lines.push(
    "",
    `<b>Alasan Izin</b> (${text.length} karakter)`,
    escapeHtml(text),
    "",
    "Pastikan alasan sudah sesuai sebelum mengirim:"
  );
  return lines.join("\n");
}

/** Formats the participant's daily status summary, warnings, and mentor revision alerts. */
export function formatStatusMessage({ me, home, eligibility, revisionLogs = [], dryRun = false }) {
  const emoji = STATUS_EMOJIS[eligibility.reasonCode] || "ℹ️";
  const rolePart = me?.job_role ? ` (${escapeHtml(me.job_role)})` : "";
  const companyPart = me?.internship_company ? ` | ${escapeHtml(me.internship_company)}` : "";
  const lines = [
    "<b>📊 Status MagangHub Monev</b>",
    `Peserta: ${escapeHtml(me?.name || "-")}${rolePart}${companyPart}`,
    `Tanggal Server: <code>${escapeHtml(formatDateId(home?.date))}</code>`,
    `Status Hari Ini: ${emoji} ${escapeHtml(eligibility.message)}`,
  ];

  if (eligibility.activeWarnings.length > 0) {
    lines.push("", "<b>⚠️ Peringatan Ketidakhadiran:</b>", ...formatWarningLines(eligibility.activeWarnings, { includePeriod: true }));
  }

  if (revisionLogs.length > 0) {
    const dates = revisionLogs.map((l) => formatDateId(l.date)).filter(Boolean).join(", ");
    lines.push("", `<b>🛠️ Perlu Revisi Mentor:</b> ${revisionLogs.length} laporan (${escapeHtml(dates)}). Perbaiki lewat web Monev.`);
  }

  if (dryRun) lines.push("", "<i>Mode DRY_RUN: aktif</i>");
  return lines.join("\n");
}

/** Formats the daily scheduled attendance reminder message. */
export function formatReminderMessage({ date, activeWarnings = [], gitConfigured = false }) {
  const actionHint = gitConfigured
    ? "Tekan tombol di bawah untuk mengambil commit hari ini (atau isi catatan manual) dan membuat draft laporan."
    : "Tekan tombol di bawah atau kirim <code>/absen kegiatan hari ini</code> untuk menyusun draft laporan harian Anda.";

  const warningBlock =
    activeWarnings.length > 0
      ? `\n\n⚠️ <b>Peringatan absen aktif:</b>\n${formatWarningLines(activeWarnings).join("\n")}`
      : "";

  return `⏰ <b>Reminder Absen MagangHub Monev (${escapeHtml(formatDateId(date))})</b>\n\nLaporan harian dan kehadiran hari ini belum diisi. ${actionHint}${warningBlock}`;
}

/** Formats the multi-repository commit summary and selection prompt when 2+ repos have commits today. */
export function formatRepoPickerMessage({ date, repoChoices = [], warnings = [] }) {
  const lines = [
    `🔎 <b>Ditemukan commit pada <code>${escapeHtml(formatDateId(date))}</code> di ${repoChoices.length} repo:</b>`,
    "",
  ];

  repoChoices.forEach((choice, idx) => {
    const latestMsg = String(choice.commits[0]?.message || "")
      .split(/\r?\n/)[0]
      .trim();
    const snippet = latestMsg ? `\n   <i>"${escapeHtml(truncatePlainText(latestMsg, 60))}"</i>` : "";
    lines.push(`${idx + 1}. <b>${escapeHtml(choice.repo)}</b> (${choice.commits.length} commit)${snippet}`);
  });

  if (warnings.length > 0) {
    lines.push("", "<i>Catatan Git:</i>", ...warnings.map((w) => `• ${escapeHtml(w)}`));
  }

  lines.push("", "Pilih repo yang ingin dibuatkan draft laporan, atau gabung semua:");
  return lines.join("\n");
}
