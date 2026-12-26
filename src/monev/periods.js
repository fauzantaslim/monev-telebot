/**
 * @module monev/periods
 * Internship period calculation, progress bar rendering, period attendance/log aggregation,
 * effective working day counting, and Kemnaker stipend estimation.
 */

import { formatRupiah, parseRupiahInput } from "../utils/currency.js";
import {
  addDaysYmd,
  addMonthsClampedYmd,
  extractYmd,
  parseYmdParts,
} from "../utils/date.js";

export { extractYmd, formatRupiah, parseRupiahInput };

const MAX_PERIODS = 24;
const WEEKDAY_NAMES = [
  "SUNDAY",
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
];

/** Builds all internship periods from internship start date to end date. */
export function buildInternshipPeriods(startIsoOrYmd, endIsoOrYmd) {
  const startYmd = extractYmd(startIsoOrYmd);
  const endYmd = extractYmd(endIsoOrYmd);
  if (!startYmd || !endYmd || startYmd > endYmd) return [];

  const periods = [];
  for (let i = 0; i < MAX_PERIODS; i++) {
    const startDate = addMonthsClampedYmd(startYmd, i);
    if (startDate > endYmd) break;

    const naturalEnd = addDaysYmd(addMonthsClampedYmd(startYmd, i + 1), -1);
    const endDate = naturalEnd > endYmd ? endYmd : naturalEnd;
    periods.push({ number: i + 1, startDate, endDate });

    if (endDate >= endYmd) break;
  }
  return periods;
}

/** Resolves the active internship period for `todayYmd`. */
export function findCurrentPeriod(periods, todayYmd) {
  if (!Array.isArray(periods) || periods.length === 0) return null;
  if (!todayYmd) return periods[0];

  const exact = periods.find((p) => p.startDate <= todayYmd && todayYmd <= p.endDate);
  if (exact) return exact;
  return todayYmd < periods[0].startDate ? periods[0] : periods[periods.length - 1];
}

/** Returns `YYYY-MM-01` month start dates touched by the given period. */
export function getMonthsTouchedByPeriod(startDate, endDate) {
  const startYmd = extractYmd(startDate);
  const endYmd = extractYmd(endDate);
  if (!startYmd || !endYmd || startYmd > endYmd) return [];

  const { y: sy, m: sm } = parseYmdParts(startYmd);
  const { y: ey, m: em } = parseYmdParts(endYmd);
  const months = [];

  for (let curY = sy, curM = sm; curY < ey || (curY === ey && curM <= em); ) {
    months.push(`${curY}-${String(curM).padStart(2, "0")}-01`);
    curM += 1;
    if (curM > 12) {
      curM = 1;
      curY += 1;
    }
    if (months.length > MAX_PERIODS) break;
  }
  return months;
}

/** Computes overall internship duration progress in days and percentage (0–100). */
export function computeInternshipProgress({ startDate, endDate, todayYmd }) {
  const s = extractYmd(startDate);
  const e = extractYmd(endDate);
  const t = extractYmd(todayYmd);
  if (!s || !e || !t) {
    return { elapsedDays: 0, totalDays: 0, remainingDays: 0, percent: 0 };
  }

  const msPerDay = 86400000;
  const sMs = Date.parse(`${s}T00:00:00Z`);
  const totalDays = Math.max(1, Math.floor((Date.parse(`${e}T00:00:00Z`) - sMs) / msPerDay) + 1);
  const elapsedDays = Math.min(totalDays, Math.max(0, Math.floor((Date.parse(`${t}T00:00:00Z`) - sMs) / msPerDay) + 1));

  return {
    elapsedDays,
    totalDays,
    remainingDays: Math.max(0, totalDays - elapsedDays),
    percent: Math.round((elapsedDays / totalDays) * 100),
  };
}

/** Renders a Unicode progress bar for Telegram messages. */
export function renderProgressBar(percent, width = 10) {
  const clamped = Math.min(100, Math.max(0, Number(percent) || 0));
  const filled = Math.round((clamped / 100) * width);
  return `${"█".repeat(filled)}${"░".repeat(width - filled)} ${clamped}%`;
}

/** Aggregates attendance and daily log statistics for a single period. */
export function summarizePeriodStats({ attendances = [], dailyLogs = [], period = null }) {
  const inPeriod = (dateStr) => {
    const d = extractYmd(dateStr);
    if (!d) return false;
    return !period || (d >= period.startDate && d <= period.endDate);
  };

  const filteredAtt = attendances.filter((a) => inPeriod(a?.date));
  const filteredLogs = dailyLogs.filter((l) => inPeriod(l?.date));

  const stats = {
    attendanceTotal: filteredAtt.length,
    presentTotal: 0,
    presentApproved: 0,
    presentPending: 0,
    presentRejected: 0,
    leaveTotal: 0,
    leaveApproved: 0,
    leavePending: 0,
    paidLeaveLimit: 3,
    absentTotal: 0,
    pendingDates: [],
    logsApproved: 0,
    logsPending: 0,
    logsNeedsRevision: 0,
    logsDraft: 0,
    revisionDates: [],
  };

  for (const att of filteredAtt) {
    const status = String(att?.status || "").toUpperCase();
    const approval = String(att?.approval_status || "").toUpperCase();
    const date = extractYmd(att?.date);

    if (status === "PRESENT") {
      stats.presentTotal++;
      if (approval === "APPROVED") stats.presentApproved++;
      else if (approval === "REJECTED") stats.presentRejected++;
      else {
        stats.presentPending++;
        if (date) stats.pendingDates.push(date);
      }
    } else if (status === "ON_LEAVE") {
      stats.leaveTotal++;
      if (approval === "APPROVED") stats.leaveApproved++;
      else if (approval !== "REJECTED") {
        stats.leavePending++;
        if (date) stats.pendingDates.push(date);
      }
    } else if (status === "ABSENT") {
      stats.absentTotal++;
    }
  }

  for (const log of filteredLogs) {
    const state = String(log?.state || "").toUpperCase();
    const date = extractYmd(log?.date);
    if (state === "APPROVED") stats.logsApproved++;
    else if (state === "SUBMITTED" || state === "REVISION_SUBMITTED") stats.logsPending++;
    else if (state === "NEEDS_REVISION") {
      stats.logsNeedsRevision++;
      if (date) stats.revisionDates.push(date);
    } else if (state === "DRAFT") {
      stats.logsDraft++;
    }
  }

  stats.pendingDates.sort();
  stats.revisionDates.sort();
  return stats;
}

function holidayAppliesToPlacement(holiday, { provinceCode, regencyCode }) {
  if (!holiday || holiday.deleted_by) return false;
  const scope = String(holiday.scope || "").toUpperCase();
  const type = String(holiday.type || "").toUpperCase();

  if (scope === "NATIONAL" || (!scope && type === "NATIONAL")) return true;
  if (scope === "PROVINCE") {
    return Boolean(provinceCode && String(holiday.province_code) === String(provinceCode));
  }
  if (scope === "REGENCY") {
    return Boolean(regencyCode && String(holiday.regency_code) === String(regencyCode));
  }
  return !holiday.province_code && !holiday.regency_code;
}

/** Counts effective working days in a period excluding off-days and applicable holidays. */
export function countWorkingDaysInPeriod({
  period,
  offDays = [],
  holidays = [],
  provinceCode = null,
  regencyCode = null,
}) {
  if (!period?.startDate || !period?.endDate || period.startDate > period.endDate) {
    return { totalWorkingDays: 0, offDayCount: 0, holidayCount: 0 };
  }

  const offSet = new Set(offDays.map((d) => String(d).trim().toUpperCase()).filter(Boolean));
  const holidayDates = new Set(
    holidays
      .filter((h) => {
        const d = extractYmd(h?.date);
        return d && d >= period.startDate && d <= period.endDate && holidayAppliesToPlacement(h, { provinceCode, regencyCode });
      })
      .map((h) => extractYmd(h.date))
  );

  let totalWorkingDays = 0;
  let offDayCount = 0;
  let holidayCount = 0;

  for (let cursor = period.startDate, guard = 0; guard < 62 && cursor <= period.endDate; guard++, cursor = addDaysYmd(cursor, 1)) {
    const { y, m, d } = parseYmdParts(cursor);
    const weekday = WEEKDAY_NAMES[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];

    if (offSet.has(weekday)) offDayCount++;
    else if (holidayDates.has(cursor)) holidayCount++;
    else totalWorkingDays++;
  }

  return { totalWorkingDays, offDayCount, holidayCount };
}

/** Estimates monthly stipend using the Kemnaker formula with `FLOOR_TO_RUPIAH`. */
export function calculateStipendEstimate({ monthlyRate, payableDays, totalWorkingDays }) {
  const rate = Number(monthlyRate);
  const payable = Number(payableDays);
  const total = Number(totalWorkingDays);

  if (!Number.isFinite(rate) || rate <= 0 || !Number.isFinite(total) || total <= 0) return null;
  if (!Number.isFinite(payable) || payable < 0) return 0;

  return Math.floor((Math.min(payable, total) / total) * rate);
}
