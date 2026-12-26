import assert from "node:assert/strict";
import test from "node:test";
import { runStatsFlow, runUangSakuFlow } from "../src/bot/flows.js";
import { formatStatsMessage, formatUangSakuMessage } from "../src/bot/formatters.js";
import {
  buildInternshipPeriods,
  calculateStipendEstimate,
  computeInternshipProgress,
  countWorkingDaysInPeriod,
  findCurrentPeriod,
  formatRupiah,
  getMonthsTouchedByPeriod,
  parseRupiahInput,
  renderProgressBar,
  summarizePeriodStats,
} from "../src/monev/periods.js";
import { createMemoryStore } from "../src/store/redis.js";
import { createMockCtx, createMockMonev } from "./helpers/mocks.js";

test("buildInternshipPeriods computes 16th-to-15th periods accurately", () => {
  const periods = buildInternshipPeriods(
    "2026-11-16T00:00:00+07:00",
    "2027-05-15T23:59:59+07:00"
  );

  assert.equal(periods.length, 6);
  assert.deepEqual(periods[0], { number: 1, startDate: "2026-11-16", endDate: "2026-12-15" });
  assert.deepEqual(periods[1], { number: 2, startDate: "2026-12-16", endDate: "2027-01-15" });
  assert.deepEqual(periods[5], { number: 6, startDate: "2027-04-16", endDate: "2027-05-15" });

  const current = findCurrentPeriod(periods, "2026-12-26");
  assert.equal(current?.number, 2);

  assert.deepEqual(getMonthsTouchedByPeriod("2026-12-16", "2027-01-15"), [
    "2026-12-01",
    "2027-01-01",
  ]);
});

test("computeInternshipProgress and renderProgressBar calculate progress", () => {
  const prog = computeInternshipProgress({
    startDate: "2026-11-16",
    endDate: "2027-05-15",
    todayYmd: "2026-12-26",
  });

  assert.equal(prog.elapsedDays, 41);
  assert.equal(prog.totalDays, 181);
  assert.equal(prog.remainingDays, 140);
  assert.equal(prog.percent, 23);
  assert.equal(renderProgressBar(50, 10), "█████░░░░░ 50%");
});

test("summarizePeriodStats counts attendance approvals, leave quota, and daily log states", () => {
  const period = { number: 2, startDate: "2026-12-16", endDate: "2027-01-15" };
  const summary = summarizePeriodStats({
    period,
    attendances: [
      { date: "2026-12-16", status: "PRESENT", approval_status: "APPROVED" },
      { date: "2026-12-17", status: "PRESENT", approval_status: "SUBMITTED" },
      { date: "2026-12-18", status: "ON_LEAVE", approval_status: "APPROVED" },
      { date: "2026-12-10", status: "PRESENT", approval_status: "APPROVED" }, // outside period 2
    ],
    dailyLogs: [
      { date: "2026-12-16", state: "APPROVED" },
      { date: "2026-12-17", state: "SUBMITTED" },
      { date: "2026-12-18", state: "NEEDS_REVISION" },
    ],
  });

  assert.equal(summary.presentTotal, 2);
  assert.equal(summary.presentApproved, 1);
  assert.equal(summary.presentPending, 1);
  assert.equal(summary.leaveTotal, 1);
  assert.deepEqual(summary.pendingDates, ["2026-12-17"]);
  assert.equal(summary.logsApproved, 1);
  assert.equal(summary.logsPending, 1);
  assert.equal(summary.logsNeedsRevision, 1);
  assert.deepEqual(summary.revisionDates, ["2026-12-18"]);
});

test("formatUangSakuMessage shows payable breakdown without leaking account_number or NIK", () => {
  const period = { number: 1, startDate: "2026-11-16", endDate: "2026-12-15" };
  const text = formatUangSakuMessage({
    period,
    totalPeriods: 6,
    claim: {
      result: "PAYMENT_DUE",
      submitted_at: "2026-12-16T10:00:00+07:00",
      total_working_days: 22,
      payable_days: 22,
      present_days: 21,
      paid_leave_days: 1,
      unpaid_leave_days: 0,
      absent_days: 0,
      rejected_days: 0,
      missing_days: 0,
      participant: { national_id: "3175000000000001" },
      bank_account: {
        bank_name: "Bank Mandiri",
        account_number: "1234567890999",
        account_holder_name: "SECRET HOLDER",
      },
      calculation_snapshot: {
        working_day_calendar: {
          position_off_day_dates: ["2026-11-21", "2026-11-22"],
          applied_holidays: [],
        },
      },
    },
  });

  assert.match(text, /22 dari 22 hari kerja dibayar/);
  assert.match(text, /Bank Mandiri/);
  assert.equal(text.includes("1234567890999"), false);
  assert.equal(text.includes("3175000000000001"), false);
  assert.equal(text.includes("SECRET HOLDER"), false);
});

test("runStatsFlow and runUangSakuFlow render responses and handle invalid period", async () => {
  const mockMonev = createMockMonev((path, opts) => {
    if (path === "/users/me") {
      return {
        data: {
          id: "u-1",
          name: "Fauzan",
          internship_batch_name: "3A",
          internship_start_date: "2026-11-16T00:00:00+07:00",
          internship_end_date: "2027-05-15T23:59:59+07:00",
        },
      };
    }
    if (path === "/users/me/home") return { data: { date: "2026-12-26", active_internship: true } };
    if (path === "/surveys") return { data: [{ schedule_id: "sched-1" }] };
    if (path === "/participant-absence-warnings/me") return { data: [] };
    if (path === "/attendances") {
      return { data: [{ date: "2026-12-23", status: "PRESENT", approval_status: "SUBMITTED" }] };
    }
    if (path === "/daily-logs") return { data: [{ date: "2026-12-23", state: "SUBMITTED" }] };
    if (path === "/payment/claims") return { data: [] };
    if (path === "/payment/claims/readiness") {
      return {
        data: {
          ready: false,
          submission_window: {
            opens_at: "2027-01-16T00:00:00+07:00",
            closes_at: "2027-01-20T23:59:59+07:00",
            is_open: false,
          },
          requirements: { bank_account: true, internship_agreement: true },
          blockers: [
            {
              code: "ATTENDANCE_PENDING_APPROVAL",
              message: "Masih ada kehadiran menunggu persetujuan mentor",
              dates: ["2026-12-23"],
            },
          ],
        },
      };
    }
    throw new Error(`Unexpected path: ${path} ${JSON.stringify(opts)}`);
  });

  const ctx = createMockCtx();
  const config = { timezone: "Asia/Jakarta" };

  await runStatsFlow({ ctx, monev: mockMonev, config });
  assert.match(ctx.replies[0].text, /Statistik MagangHub Monev/);
  assert.match(ctx.replies[0].text, /Periode 2 \/ 6/);
  assert.match(ctx.replies[0].text, /23-12-2026/);

  await runUangSakuFlow({ ctx, monev: mockMonev, config, periodArg: "2" });
  assert.match(ctx.replies[1].text, /Uang Saku — Periode 2 \/ 6/);
  assert.match(ctx.replies[1].text, /Belum Siap Diajukan/);
  assert.match(ctx.replies[1].text, /23-12-2026/);

  await runUangSakuFlow({ ctx, monev: mockMonev, config, periodArg: "99" });
  assert.match(ctx.replies[2].text, /Nomor periode tidak valid/);
});

test("calculateStipendEstimate matches official Kemnaker formula with FLOOR_TO_RUPIAH", () => {
  // Math.floor((17 / 22) * 5729876) = 4427631
  const est = calculateStipendEstimate({
    monthlyRate: 5729876,
    payableDays: 17,
    totalWorkingDays: 22,
  });
  assert.equal(est, 4427631);
  assert.equal(formatRupiah(est), "Rp 4.427.631");

  assert.equal(parseRupiahInput("5729876"), 5729876);
  assert.equal(parseRupiahInput("Rp 5.729.876"), 5729876);
  assert.equal(parseRupiahInput("-100"), null);
  assert.equal(parseRupiahInput("abc"), null);
});

test("countWorkingDaysInPeriod excludes off_days and applicable national/regional holidays", () => {
  const period = { number: 2, startDate: "2026-12-16", endDate: "2027-01-15" }; // 31 days
  const result = countWorkingDaysInPeriod({
    period,
    offDays: ["SATURDAY", "SUNDAY"],
    provinceCode: "31",
    regencyCode: "3175",
    holidays: [
      { date: "2026-12-25", scope: "NATIONAL", type: "NATIONAL" }, // Friday -> counted
      { date: "2026-12-24", scope: "REGENCY", regency_code: "3175", type: "FORCE_MAJEURE" }, // Thursday -> counted
      { date: "2026-12-28", scope: "REGENCY", regency_code: "9999", type: "FORCE_MAJEURE" }, // Other regency -> ignored
      { date: "2026-12-26", scope: "NATIONAL", type: "NATIONAL" }, // Saturday -> already off_day
    ],
  });

  // 31 days in 2026-12-16..2027-01-15:
  // Sat/Sun: Dec 19,20,26,27, Jan 2,3,9,10 = 8 offDays
  // Applicable weekday holidays: Dec 24, Dec 25 = 2 holidays
  // Working days = 31 - 8 - 2 = 21
  assert.equal(result.offDayCount, 8);
  assert.equal(result.holidayCount, 2);
  assert.equal(result.totalWorkingDays, 21);
});

test("runUangSakuFlow shows Rupiah simulation using /setgaji rate in store", async () => {
  const store = createMemoryStore();
  await store.setUangSakuRate(5729876);

  const mockMonev = {
    async request(path) {
      if (path === "/users/me") {
        return {
          data: {
            id: "u-1",
            name: "Fauzan",
            off_days: ["SATURDAY", "SUNDAY"],
            internship_location_province_code: "31",
            internship_location_regency_code: "3175",
            internship_location_regency_name: "KOTA ADM. JAKARTA TIMUR",
            internship_start_date: "2026-11-16T00:00:00+07:00",
            internship_end_date: "2027-05-15T23:59:59+07:00",
          },
        };
      }
      if (path === "/users/me/home") return { data: { date: "2026-12-26" } };
      if (path === "/surveys") return { data: [{ schedule_id: "sched-1" }] };
      if (path === "/payment/claims") return { data: [] };
      if (path === "/payment/claims/readiness") {
        return {
          data: {
            ready: false,
            submission_window: { is_open: false },
            requirements: { bank_account: true, internship_agreement: true },
            blockers: [],
          },
        };
      }
      if (path === "/attendances") {
        return {
          data: [
            { date: "2026-12-16", status: "PRESENT", approval_status: "APPROVED" },
            { date: "2026-12-17", status: "PRESENT", approval_status: "SUBMITTED" },
          ],
        };
      }
      if (path === "/holidays") {
        return { data: [] };
      }
      throw new Error(`Unexpected path: ${path}`);
    },
  };

  const ctx = createMockCtx();

  await runUangSakuFlow({
    ctx,
    monev: mockMonev,
    store,
    config: { timezone: "Asia/Jakarta" },
    periodArg: "2",
  });

  assert.match(ctx.replies[0].text, /KOTA ADM\. JAKARTA TIMUR/);
  assert.match(ctx.replies[0].text, /Rp 5\.729\.876/);
  assert.match(ctx.replies[0].text, /<pre>[\s\S]*Jumlah Kehadiran[\s\S]*Hari Pemagangan[\s\S]*<\/pre>/);
  assert.match(ctx.replies[0].text, /Sudah Disetujui Mentor \(1\/23\)/);
  assert.match(ctx.replies[0].text, /Estimasi Saat Ini \(2\/23\)/);

  // Verify preferEdit edits the existing inline message instead of sending a new bubble
  const editCtx = createMockCtx({ callbackQuery: { message: { message_id: 42 } } });
  editCtx.reply = async () => {
    throw new Error("Should not call reply when editMessageText succeeds");
  };
  await runUangSakuFlow({
    ctx: editCtx,
    monev: mockMonev,
    store,
    config: { timezone: "Asia/Jakarta" },
    periodArg: "1",
    preferEdit: true,
  });
  assert.equal(editCtx.edited.length, 1);
  assert.match(editCtx.edited[0].text, /Periode 1 \/ 6/);
});

test("formatStatsMessage renders summary cleanly", () => {
  const out = formatStatsMessage({
    me: { name: "Fauzan", internship_batch_name: "3A" },
    period: { number: 1, startDate: "2026-11-16", endDate: "2026-12-15" },
    totalPeriods: 6,
    progress: { elapsedDays: 41, totalDays: 181, remainingDays: 140, percent: 23 },
    summary: summarizePeriodStats({ attendances: [], dailyLogs: [] }),
    claim: { result: "PAYMENT_DUE", payable_days: 22, total_working_days: 22 },
  });
  assert.match(out, /22 \/ 22/);
  assert.match(out, /Aman \(0\)/);
});
