/**
 * @module bot/formatters/stipend
 * Telegram HTML templates for `/stats` dashboard and `/uangsaku` stipend breakdown.
 */

import { calculateStipendEstimate, renderProgressBar } from "../../monev/periods.js";
import { formatRupiah } from "../../utils/currency.js";
import { formatDateId, formatIsoDateTime } from "../../utils/date.js";
import { escapeHtml, formatWarningLines } from "./common.js";

function buildKemnakerEquationPre({ payableDays, totalWorkingDays, monthlyRate, estimatedAmount }) {
  const numStr = String(payableDays);
  const denStr = String(totalWorkingDays);
  const fracWidth = Math.max(numStr.length, denStr.length, 2);
  const padCenter = (s) => {
    const pad = fracWidth - s.length;
    return " ".repeat(Math.floor(pad / 2)) + s + " ".repeat(pad - Math.floor(pad / 2));
  };

  return [
    "<pre>",
    "  Jumlah Kehadiran",
    "──────────────────── × Tarif",
    "  Hari Pemagangan",
    "",
    `  ${padCenter(numStr)}`,
    `  ${"─".repeat(fracWidth)} × ${formatRupiah(monthlyRate)}`,
    `  ${padCenter(denStr)}`,
    `= ${formatRupiah(estimatedAmount)}`,
    "</pre>",
  ].join("\n");
}

function buildFormulaUnsetLines() {
  return [
    "",
    "<b>💵 Rumus Uang Saku (Kemnaker):</b>",
    "<pre>  Jumlah Kehadiran\n──────────────────── × Tarif\n  Hari Pemagangan</pre>",
    "<i>ℹ️ Set tarif bulanan lewat /setgaji &lt;nominal&gt; (mis. /setgaji 5729876) untuk menghitung estimasi Rupiah.</i>",
  ];
}

function formatClaimStipendLines({ claim, monthlyRate, timeZone }) {
  const totalWork = Number(claim.total_working_days) || 0;
  const payable = Number(claim.payable_days) || 0;
  const pct = totalWork > 0 ? Math.round((payable / totalWork) * 100) : 0;
  const est = calculateStipendEstimate({ monthlyRate, payableDays: payable, totalWorkingDays: totalWork });
  const presentDays = Number(claim.present_days ?? 0);
  const paidLeaveDays = Number(claim.paid_leave_days ?? 0);

  const lines = [
    `<b>Status Pengajuan:</b> ✅ Diajukan (<code>${escapeHtml(claim.result || "SUBMITTED")}</code>)`,
    `Waktu Pengajuan: ${escapeHtml(formatIsoDateTime(claim.submitted_at, timeZone))}`,
    "",
    "<b>Rasio Hari Dibayar:</b>",
    `<code>${renderProgressBar(pct)}</code>`,
    `<b>${payable} dari ${totalWork} hari kerja dibayar</b>`,
    ...(est !== null
      ? [
          "",
          "<b>💵 Rumus &amp; Estimasi Uang Saku (Kemnaker):</b>",
          buildKemnakerEquationPre({ payableDays: payable, totalWorkingDays: totalWork, monthlyRate, estimatedAmount: est }),
          `• Jumlah Kehadiran: <b>${payable} hari</b> (Hadir ${presentDays} + Izin dibayar ${paidLeaveDays})`,
          `• Hari Pemagangan (1 Periode): <b>${totalWork} hari</b>`,
          `• Tarif Ditetapkan: <b>${escapeHtml(formatRupiah(monthlyRate))}/bulan</b>`,
          `• Estimasi Diterima: <b>${escapeHtml(formatRupiah(est))}</b> <i>(dibulatkan ke bawah per Rupiah)</i>`,
        ]
      : buildFormulaUnsetLines()),
    "",
    "<b>Rincian Kehadiran:</b>",
    `• Hadir: <b>${claim.present_days ?? 0}</b> hari`,
    `• Izin dibayar: <b>${claim.paid_leave_days ?? 0}</b> hari`,
    `• Izin tidak dibayar: <b>${claim.unpaid_leave_days ?? 0}</b> hari`,
    `• Tidak hadir (alpa): <b>${claim.absent_days ?? 0}</b> hari`,
    `• Ditolak: <b>${claim.rejected_days ?? 0}</b> hari`,
    `• Belum diisi: <b>${claim.missing_days ?? 0}</b> hari`,
  ];

  if ((claim.ineligible_days ?? 0) > 0) {
    lines.push(`• Tidak eligible: <b>${claim.ineligible_days}</b> hari`);
  }

  const cal = claim.calculation_snapshot?.working_day_calendar;
  if (cal) {
    const offCount = Array.isArray(cal.position_off_day_dates) ? cal.position_off_day_dates.length : 0;
    const holCount = Array.isArray(cal.applied_holidays) ? cal.applied_holidays.length : 0;
    lines.push(`• Hari libur posisi: ${offCount} hari | Libur nasional/force majeure: ${holCount} hari`);
  }

  if (claim.bank_account?.bank_name) {
    lines.push("", `🏦 Bank penerima: <b>${escapeHtml(claim.bank_account.bank_name)}</b> <i>(nomor rekening disembunyikan)</i>`);
  }

  lines.push("", "<i>Catatan: API Monev tidak mengirim nominal Rupiah ke akun Peserta; nominal di atas adalah hasil hitung estimasi (FLOOR_TO_RUPIAH).</i>");
  return lines;
}

function formatReadinessStipendLines({ readiness, summary, workingDays, monthlyRate, timeZone }) {
  const win = readiness.submission_window || {};
  const req = readiness.requirements || {};
  const blockers = Array.isArray(readiness.blockers) ? readiness.blockers : [];

  const lines = [
    `<b>Status Kesiapan:</b> ${readiness.ready ? "✅ Siap Diajukan" : "⏳ Belum Siap Diajukan"}`,
    `<b>Jendela Pengajuan:</b> ${win.is_open ? "🟢 Terbuka" : "🔒 Belum Dibuka"}`,
    `• Buka: ${escapeHtml(formatIsoDateTime(win.opens_at, timeZone))}`,
    `• Tutup: ${escapeHtml(formatIsoDateTime(win.closes_at, timeZone))}`,
    "",
  ];

  if (workingDays?.totalWorkingDays > 0 && summary) {
    const totalWork = workingDays.totalWorkingDays;
    const approvedPayable = summary.presentApproved + Math.min(summary.leaveApproved, summary.paidLeaveLimit);
    const currentPayable = summary.presentTotal + Math.min(summary.leaveTotal, summary.paidLeaveLimit);
    const pctCurrent = Math.round((currentPayable / totalWork) * 100);

    lines.push(
      "<b>Simulasi Perhitungan Periode Berjalan:</b>",
      `<code>${renderProgressBar(pctCurrent)}</code>`,
      `• Hari pemagangan periode ini: <b>${totalWork}</b> hari (libur posisi ${workingDays.offDayCount}, libur nasional/daerah ${workingDays.holidayCount})`,
      `• Kehadiran terhitung: <b>${currentPayable}</b> hari (Disetujui: ${approvedPayable}, Menunggu mentor: ${summary.presentPending + summary.leavePending})`
    );

    if (monthlyRate) {
      const estApproved = calculateStipendEstimate({ monthlyRate, payableDays: approvedPayable, totalWorkingDays: totalWork });
      const estCurrent = calculateStipendEstimate({ monthlyRate, payableDays: currentPayable, totalWorkingDays: totalWork });
      lines.push(
        "",
        "<b>💵 Rumus &amp; Estimasi Uang Saku (Kemnaker):</b>",
        buildKemnakerEquationPre({ payableDays: currentPayable, totalWorkingDays: totalWork, monthlyRate, estimatedAmount: estCurrent ?? 0 }),
        `• Jumlah Kehadiran Saat Ini: <b>${currentPayable} hari</b> (Disetujui ${approvedPayable}, Menunggu ${summary.presentPending + summary.leavePending})`,
        `• Hari Pemagangan (1 Periode): <b>${totalWork} hari</b>`,
        `• Tarif Ditetapkan: <b>${escapeHtml(formatRupiah(monthlyRate))}/bulan</b>`,
        `• Sudah Disetujui Mentor (${approvedPayable}/${totalWork}): <b>${escapeHtml(formatRupiah(estApproved ?? 0))}</b>`,
        `• Estimasi Saat Ini (${currentPayable}/${totalWork}): <b>${escapeHtml(formatRupiah(estCurrent ?? 0))}</b>`,
        `• Proyeksi Penuh (${totalWork}/${totalWork}): <b>${escapeHtml(formatRupiah(monthlyRate))}</b>`
      );
    } else {
      lines.push(...buildFormulaUnsetLines());
    }
    lines.push("");
  }

  lines.push(
    "<b>Kelengkapan Syarat:</b>",
    `• Rekening bank: ${req.bank_account ? "✅ Lengkap" : "❌ Belum lengkap"}`,
    `• Perjanjian magang: ${req.internship_agreement ? "✅ Lengkap" : "❌ Belum lengkap"}`
  );

  if (readiness.final_survey?.required) {
    lines.push(
      `• Survei akhir peserta: ${readiness.final_survey.participant_answered ? "✅ Sudah diisi" : "❌ Belum diisi"}`,
      `• Survei akhir mentor: ${readiness.final_survey.mentor_answered ? "✅ Sudah diisi" : "⏳ Belum diisi"}`
    );
  }

  if (blockers.length > 0) {
    lines.push("", `<b>🚧 Kendala / Blocker (${blockers.length}):</b>`);
    for (const b of blockers) {
      const datesNote =
        Array.isArray(b.dates) && b.dates.length > 0
          ? `\n  Tanggal: <code>${escapeHtml(b.dates.slice(0, 12).map(formatDateId).join(", "))}</code>${b.dates.length > 12 ? ` (+${b.dates.length - 12} lagi)` : ""}`
          : "";
      lines.push(`• ${escapeHtml(b.message || b.code)}${datesNote}`);
    }
  } else {
    lines.push("", "✅ Tidak ada kendala (blocker) untuk pengajuan periode ini.");
  }

  if (monthlyRate) {
    lines.push("", "<i>Catatan: Estimasi berdasarkan rumus Kemnaker (FLOOR_TO_RUPIAH) &amp; tarif yang Anda set, bukan nominal resmi dari API Monev.</i>");
  }
  return lines;
}

/** Formats the period statistics and overall internship progress dashboard for `/stats`. */
export function formatStatsMessage({
  me,
  period,
  totalPeriods,
  progress,
  summary,
  claim = null,
  readiness = null,
  warnings = [],
  workingDays = null,
  monthlyRate = null,
}) {
  const pendingBlocker = readiness?.blockers?.find(
    (b) => b?.code === "ATTENDANCE_PENDING_APPROVAL" && Array.isArray(b.dates)
  );
  const pendingDates = pendingBlocker?.dates?.length > 0 ? pendingBlocker.dates : summary.pendingDates;

  const lines = [
    "<b>📈 Statistik MagangHub Monev</b>",
    `Peserta: ${escapeHtml(me?.name || "-")}${me?.internship_batch_name ? ` (Batch ${escapeHtml(me.internship_batch_name)})` : ""}`,
    "",
    "<b>🗓️ Progres Total Magang</b>",
    `<code>${renderProgressBar(progress.percent)}</code>`,
    `Hari ke-${progress.elapsedDays} dari ${progress.totalDays} hari (sisa ${progress.remainingDays} hari)`,
    "",
    `<b>📌 Periode ${period.number} / ${totalPeriods}</b> (<code>${escapeHtml(formatDateId(period.startDate))}</code> s.d. <code>${escapeHtml(formatDateId(period.endDate))}</code>)`,
    `• Hadir: <b>${summary.presentTotal}</b> hari (Disetujui: ${summary.presentApproved}, Menunggu: ${summary.presentPending}${summary.presentRejected > 0 ? `, Ditolak: ${summary.presentRejected}` : ""})`,
    `• Kuota Izin Dibayar: <b>${summary.leaveTotal} / ${summary.paidLeaveLimit}</b> hari${summary.leaveTotal > summary.paidLeaveLimit ? " (lebih dari kuota dibayar)" : ""}`,
    `• Tidak Hadir (Alpa): <b>${summary.absentTotal}</b> hari`,
    `• Laporan Harian: Disetujui ${summary.logsApproved} | Menunggu ${summary.logsPending}${summary.logsNeedsRevision > 0 ? ` | ⚠️ Revisi ${summary.logsNeedsRevision}` : ""}${summary.logsDraft > 0 ? ` | Draft ${summary.logsDraft}` : ""}`,
  ];

  if (pendingDates.length > 0) {
    const shown = pendingDates.slice(0, 10).map(formatDateId).join(", ");
    const more = pendingDates.length > 10 ? ` (+${pendingDates.length - 10} lainnya)` : "";
    lines.push(`• Menunggu Approval Mentor (${pendingDates.length}): <code>${escapeHtml(shown)}</code>${more}`);
  }

  if (summary.revisionDates.length > 0) {
    lines.push(`• ⚠️ Perlu Revisi Mentor: <code>${escapeHtml(summary.revisionDates.map(formatDateId).join(", "))}</code>`);
  }

  lines.push("", "<b>💰 Status Uang Saku Periode Ini</b>");
  if (claim) {
    const pct = claim.total_working_days > 0 ? Math.round((claim.payable_days / claim.total_working_days) * 100) : 0;
    const est = calculateStipendEstimate({
      monthlyRate,
      payableDays: claim.payable_days,
      totalWorkingDays: claim.total_working_days,
    });
    lines.push(
      `• Status: ✅ Sudah diajukan (<code>${escapeHtml(claim.result || "SUBMITTED")}</code>)`,
      `• Hari dibayar: <b>${claim.payable_days} / ${claim.total_working_days}</b> hari kerja (${pct}%)`
    );
    if (est !== null) lines.push(`• Estimasi diterima: <b>${escapeHtml(formatRupiah(est))}</b>`);
  } else if (readiness) {
    const blockerCount = Array.isArray(readiness.blockers) ? readiness.blockers.length : 0;
    lines.push(
      `• Kesiapan: ${readiness.ready ? "✅ Siap diajukan" : `⏳ Belum siap (${blockerCount} kendala)`}`,
      `• Jendela pengajuan: ${readiness.submission_window?.is_open ? "🟢 Terbuka" : "🔒 Belum dibuka"}`
    );
    if (workingDays?.totalWorkingDays > 0 && monthlyRate) {
      const currentPayable = summary.presentTotal + Math.min(summary.leaveTotal, summary.paidLeaveLimit);
      const estCurrent = calculateStipendEstimate({
        monthlyRate,
        payableDays: currentPayable,
        totalWorkingDays: workingDays.totalWorkingDays,
      });
      if (estCurrent !== null) {
        lines.push(`• Estimasi berjalan (${currentPayable}/${workingDays.totalWorkingDays} hari): <b>${escapeHtml(formatRupiah(estCurrent))}</b>`);
      }
    }
  } else {
    lines.push("• Belum ada pengajuan uang saku untuk periode ini.");
  }

  if (warnings.length > 0) {
    lines.push("", "<b>⚠️ Peringatan Ketidakhadiran</b>", ...formatWarningLines(warnings));
  } else {
    lines.push("", "🛡️ Peringatan ketidakhadiran: <b>Aman (0)</b>");
  }

  return lines.join("\n");
}

/** Formats period stipend details without leaking bank account numbers or NIK. */
export function formatUangSakuMessage({
  me = null,
  period,
  totalPeriods,
  claim = null,
  readiness = null,
  summary = null,
  workingDays = null,
  monthlyRate = null,
  timeZone = "Asia/Jakarta",
}) {
  const locationLabel = me?.internship_location_regency_name || claim?.placement?.regency_name || null;
  const lines = [
    `<b>💰 Uang Saku — Periode ${period.number} / ${totalPeriods}</b>`,
    `Rentang: <code>${escapeHtml(formatDateId(period.startDate))}</code> s.d. <code>${escapeHtml(formatDateId(period.endDate))}</code>`,
  ];
  if (locationLabel) lines.push(`Lokasi Posisi: ${escapeHtml(locationLabel)}`);
  lines.push("");

  if (claim) {
    return [...lines, ...formatClaimStipendLines({ claim, monthlyRate, timeZone })].join("\n");
  }
  if (readiness) {
    return [...lines, ...formatReadinessStipendLines({ readiness, summary, workingDays, monthlyRate, timeZone })].join("\n");
  }

  lines.push("ℹ️ Belum ada data klaim maupun kesiapan uang saku untuk periode ini.");
  return lines.join("\n");
}
