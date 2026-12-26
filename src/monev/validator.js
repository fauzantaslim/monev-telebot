/**
 * @module monev/validator
 * Daily report field validation and attendance eligibility evaluation.
 */

import {
  formatDateId,
  getDateRangeInTimeZone,
  getTodayYmd,
  getWibDateRange,
  parseDateInputToYmd,
} from "../utils/date.js";

export {
  formatDateId,
  getDateRangeInTimeZone,
  getTodayYmd,
  getWibDateRange,
  parseDateInputToYmd,
};

/** Minimum character length per daily report field required by Monev. */
export const MIN_REPORT_FIELD_LENGTH = 100;

/** Daily report field keys and UI labels. */
export const REPORT_FIELDS = [
  { key: "activity_log", label: "Uraian Aktivitas" },
  { key: "lesson_learned", label: "Pembelajaran yang Diperoleh" },
  { key: "obstacles", label: "Kendala yang Dialami" },
];

/** Validates that all three daily report fields meet the minimum character length. */
export function validateDailyReport(report) {
  const errors = [];
  const lengths = {};

  for (const { key, label } of REPORT_FIELDS) {
    const value = typeof report?.[key] === "string" ? report[key].trim() : "";
    lengths[key] = value.length;
    if (value.length < MIN_REPORT_FIELD_LENGTH) {
      errors.push(
        `${label} (${key}) baru ${value.length} karakter (minimal ${MIN_REPORT_FIELD_LENGTH} karakter).`
      );
    }
  }

  return { valid: errors.length === 0, errors, lengths };
}

/** Evaluates whether the participant can/should submit attendance today. */
export function evaluateAttendanceEligibility({ home, surveys = [], warnings = [] }) {
  const blockingSurveys = surveys.filter((s) => s?.blocks_attendance && !s?.submitted_at);
  const activeWarnings = Array.isArray(warnings) ? warnings : [];

  const result = (canSubmit, reasonCode, message) => ({
    canSubmit,
    reasonCode,
    message,
    blockingSurveys,
    activeWarnings,
  });

  if (!home) {
    return result(false, "HOME_UNAVAILABLE", "Status hari ini belum dapat dimuat dari server Monev.");
  }
  if (!home.active_internship) {
    return result(false, "INACTIVE_INTERNSHIP", "Status magang tidak aktif; pengisian laporan tidak tersedia.");
  }
  if (home.is_holiday || home.is_scheduled_off_day) {
    return result(
      false,
      "OFF_DAY",
      `Hari ini (${formatDateId(home.date)}) adalah hari libur / jadwal libur posisi. Tidak perlu absen.`
    );
  }
  if (home.has_attendance) {
    return result(
      false,
      "ALREADY_FILLED",
      `Kehadiran dan laporan harian untuk ${formatDateId(home.date)} sudah tercatat.`
    );
  }
  if (blockingSurveys.length > 0) {
    return result(
      false,
      "SURVEY_BLOCKED",
      "Ada survei akhir program yang memblokir absen. Silakan isi survei di web Monev terlebih dahulu."
    );
  }

  return result(
    true,
    "READY",
    `Laporan dan kehadiran untuk ${formatDateId(home.date)} belum diisi.`
  );
}
