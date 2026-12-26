import assert from "node:assert/strict";
import test from "node:test";
import {
  evaluateAttendanceEligibility,
  formatDateId,
  getDateRangeInTimeZone,
  getWibDateRange,
  MIN_REPORT_FIELD_LENGTH,
  parseDateInputToYmd,
  validateDailyReport,
} from "../src/monev/validator.js";

test("validateDailyReport rejects fields under 100 characters", () => {
  const result = validateDailyReport({
    activity_log: "Kerja singkat",
    lesson_learned: "a".repeat(MIN_REPORT_FIELD_LENGTH),
    obstacles: "b".repeat(MIN_REPORT_FIELD_LENGTH - 1),
  });

  assert.equal(result.valid, false);
  assert.equal(result.errors.length, 2);
  assert.equal(result.lengths.activity_log, 13);
  assert.equal(result.lengths.lesson_learned, 100);
  assert.equal(result.lengths.obstacles, 99);
});

test("validateDailyReport passes when all 3 fields are >= 100 characters", () => {
  const result = validateDailyReport({
    activity_log: "x".repeat(120),
    lesson_learned: "y".repeat(110),
    obstacles: "z".repeat(100),
  });

  assert.equal(result.valid, true);
  assert.deepEqual(result.errors, []);
});

test("evaluateAttendanceEligibility handles off day, already filled, survey block, and ready", () => {
  const offDay = evaluateAttendanceEligibility({
    home: {
      date: "2026-12-26",
      active_internship: true,
      is_holiday: false,
      is_scheduled_off_day: true,
      has_attendance: false,
    },
  });
  assert.equal(offDay.canSubmit, false);
  assert.equal(offDay.reasonCode, "OFF_DAY");

  const filled = evaluateAttendanceEligibility({
    home: {
      date: "2026-12-28",
      active_internship: true,
      is_holiday: false,
      is_scheduled_off_day: false,
      has_attendance: true,
    },
  });
  assert.equal(filled.canSubmit, false);
  assert.equal(filled.reasonCode, "ALREADY_FILLED");

  const blocked = evaluateAttendanceEligibility({
    home: {
      date: "2026-12-28",
      active_internship: true,
      is_holiday: false,
      is_scheduled_off_day: false,
      has_attendance: false,
    },
    surveys: [{ blocks_attendance: true, submitted_at: null }],
  });
  assert.equal(blocked.canSubmit, false);
  assert.equal(blocked.reasonCode, "SURVEY_BLOCKED");

  const ready = evaluateAttendanceEligibility({
    home: {
      date: "2026-12-28",
      active_internship: true,
      is_holiday: false,
      is_scheduled_off_day: false,
      has_attendance: false,
    },
    surveys: [{ blocks_attendance: false, submitted_at: null }],
  });
  assert.equal(ready.canSubmit, true);
  assert.equal(ready.reasonCode, "READY");
});

test("getDateRangeInTimeZone supports WIB, WITA, and WIT accurately", () => {
  const wib = getWibDateRange("2026-12-28");
  assert.equal(wib.sinceIso, "2026-12-27T17:00:00.000Z");
  assert.equal(wib.untilIso, "2026-12-28T16:59:59.000Z");

  const wita = getDateRangeInTimeZone("2026-12-28", "Asia/Makassar");
  assert.equal(wita.sinceIso, "2026-12-27T16:00:00.000Z");
  assert.equal(wita.untilIso, "2026-12-28T15:59:59.000Z");

  const wit = getDateRangeInTimeZone("2026-12-28", "Asia/Jayapura");
  assert.equal(wit.sinceIso, "2026-12-27T15:00:00.000Z");
  assert.equal(wit.untilIso, "2026-12-28T14:59:59.000Z");
});

test("formatDateId and parseDateInputToYmd convert between YYYY-MM-DD and DD-MM-YYYY", () => {
  assert.equal(formatDateId("2026-12-26"), "26-12-2026");
  assert.equal(formatDateId("2026-12-26T08:00:00+07:00"), "26-12-2026");
  assert.equal(formatDateId("22-12-2026"), "22-12-2026");

  assert.equal(parseDateInputToYmd("22-12-2026"), "2026-12-22");
  assert.equal(parseDateInputToYmd("2026-12-22"), "2026-12-22");
  assert.equal(parseDateInputToYmd("30-02-2026"), null);
  assert.equal(parseDateInputToYmd("bantu rapat"), null);
});
