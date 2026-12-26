/**
 * @module bot/flows/reporting
 * Read-only reporting flows: `/status`, `/stats`, and `/uangsaku`.
 */

import {
  getAttendances,
  getDailyLogs,
  getHolidays,
  getPaymentClaimDetail,
  getPaymentClaims,
  getPaymentReadiness,
} from "../../monev/endpoints.js";
import {
  computeInternshipProgress,
  countWorkingDaysInPeriod,
  getMonthsTouchedByPeriod,
  summarizePeriodStats,
} from "../../monev/periods.js";
import { evaluateAttendanceEligibility } from "../../monev/validator.js";
import {
  buildStatsKeyboard,
  buildStatusActionKeyboard,
  buildUangSakuKeyboard,
  formatStatsMessage,
  formatStatusMessage,
  formatUangSakuMessage,
} from "../formatters.js";
import { fetchParticipantContext, replyOrEdit, resolvePeriodContext } from "./shared.js";

/** Checks today's attendance status, absence warnings, and `NEEDS_REVISION` logs. */
export async function runStatusCheck({ ctx, monev, config }) {
  const { me, home, surveys, warnings } = await fetchParticipantContext({
    monev,
    config,
    includeWarnings: true,
  });

  let revisionLogs = [];
  if (me?.id && home?.date) {
    const monthStart = `${home.date.slice(0, 7)}-01`;
    const logs = await getDailyLogs(monev, { participantId: me.id, date: monthStart, limit: 100 }).catch(() => []);
    revisionLogs = logs.filter((l) => l?.state === "NEEDS_REVISION");
  }

  const eligibility = evaluateAttendanceEligibility({ home, surveys, warnings });
  const text = formatStatusMessage({
    me,
    home,
    eligibility,
    revisionLogs,
    dryRun: config.absen.dryRun,
  });

  const replyMarkup = buildStatusActionKeyboard({
    canSubmit: eligibility.canSubmit,
    dryRun: config.absen.dryRun,
  });

  await ctx.reply(text, {
    parse_mode: "HTML",
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  });
}

function computeWorkingDaysForPeriod({ me, period, holidays }) {
  return countWorkingDaysInPeriod({
    period,
    offDays: me?.off_days || [],
    holidays,
    provinceCode: me?.internship_location_province_code,
    regencyCode: me?.internship_location_regency_code,
  });
}

/** Displays the period attendance, daily log, and overall internship progress dashboard (`/stats`). */
export async function runStatsFlow({
  ctx,
  monev,
  store = null,
  config,
  periodArg = "",
  preferEdit = false,
}) {
  const resolved = await resolvePeriodContext({
    ctx,
    monev,
    store,
    config,
    periodArg,
    includeWarnings: true,
  });
  if (!resolved) return;

  const { me, warnings, dateYmd, monthlyRate, periods, period, scheduleId } = resolved;
  const touchedMonths = getMonthsTouchedByPeriod(period.startDate, period.endDate);

  const [attRes, logsByMonth, claims] = await Promise.all([
    getAttendances(monev, {
      participantId: me.id,
      startDate: period.startDate,
      endDate: period.endDate,
      limit: 100,
    }),
    Promise.all(
      touchedMonths.map((monthStart) =>
        getDailyLogs(monev, { participantId: me.id, date: monthStart, limit: 100 }).catch(() => [])
      )
    ),
    getPaymentClaims(monev, { periodStart: period.startDate }).catch(() => []),
  ]);

  const attendances = Array.isArray(attRes?.data) ? attRes.data : [];
  const dailyLogs = logsByMonth.flat();
  const claim = claims[0] || null;

  let readiness = null;
  let workingDays = null;
  if (!claim && scheduleId) {
    const [readinessRes, holidays] = await Promise.all([
      getPaymentReadiness(monev, {
        participantId: me.id,
        scheduleId,
        periodStart: period.startDate,
      }).catch(() => null),
      monthlyRate ? getHolidays(monev).catch(() => []) : Promise.resolve([]),
    ]);
    readiness = readinessRes;
    if (monthlyRate) {
      workingDays = computeWorkingDaysForPeriod({ me, period, holidays });
    }
  }

  const progress = computeInternshipProgress({
    startDate: me?.internship_start_date,
    endDate: me?.internship_end_date,
    todayYmd: dateYmd,
  });
  const summary = summarizePeriodStats({ attendances, dailyLogs, period });

  const message = formatStatsMessage({
    me,
    period,
    totalPeriods: periods.length,
    progress,
    summary,
    claim,
    readiness,
    warnings,
    workingDays,
    monthlyRate,
    timeZone: config.timezone,
  });

  await replyOrEdit({
    ctx,
    text: message,
    preferEdit,
    options: {
      parse_mode: "HTML",
      reply_markup: buildStatsKeyboard({ periodNumber: period.number, totalPeriods: periods.length }),
    },
  });
}

/** Displays period stipend calculation details and blockers (`/uangsaku`). */
export async function runUangSakuFlow({
  ctx,
  monev,
  store = null,
  config,
  periodArg = "",
  preferEdit = false,
}) {
  const resolved = await resolvePeriodContext({
    ctx,
    monev,
    store,
    config,
    periodArg,
    includeWarnings: false,
  });
  if (!resolved) return;

  const { me, monthlyRate, periods, period, scheduleId } = resolved;
  const claims = await getPaymentClaims(monev, { periodStart: period.startDate });

  let claim = null;
  let readiness = null;
  let summary = null;
  let workingDays = null;

  if (claims.length > 0) {
    const summaryClaim = claims[0];
    claim = summaryClaim?.id
      ? await getPaymentClaimDetail(monev, summaryClaim.id).catch(() => summaryClaim)
      : summaryClaim;
  } else {
    const [readinessRes, attRes, holidays] = await Promise.all([
      scheduleId
        ? getPaymentReadiness(monev, {
            participantId: me.id,
            scheduleId,
            periodStart: period.startDate,
          }).catch(() => null)
        : Promise.resolve(null),
      getAttendances(monev, {
        participantId: me.id,
        startDate: period.startDate,
        endDate: period.endDate,
        limit: 100,
      }).catch(() => ({ data: [] })),
      getHolidays(monev).catch(() => []),
    ]);

    readiness = readinessRes;
    const attendances = Array.isArray(attRes?.data) ? attRes.data : [];
    summary = summarizePeriodStats({ attendances, dailyLogs: [], period });
    workingDays = computeWorkingDaysForPeriod({ me, period, holidays });
  }

  const message = formatUangSakuMessage({
    me,
    period,
    totalPeriods: periods.length,
    claim,
    readiness,
    summary,
    workingDays,
    monthlyRate,
    timeZone: config.timezone,
  });

  await replyOrEdit({
    ctx,
    text: message,
    preferEdit,
    options: {
      parse_mode: "HTML",
      reply_markup: buildUangSakuKeyboard({ periodNumber: period.number, totalPeriods: periods.length }),
    },
  });
}
