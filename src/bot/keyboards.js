/**
 * @module bot/keyboards
 * Centralized builders for Telegram InlineKeyboards and Reply Keyboards (grammY).
 */

import { InlineKeyboard, Keyboard } from "grammy";

/** Action inline keyboard for daily report draft previews. */
export function buildDraftKeyboard({ gitConfigured = false, hasLocationOverride = false } = {}) {
  const manualLabel = gitConfigured ? "📝 Input Manual" : "📝 Tulis Ulang Catatan";
  const kb = new InlineKeyboard()
    .text("✅ Kirim Absen", "absen:submit")
    .text("✏️ Revisi Draft", "absen:revise")
    .row()
    .text(manualLabel, "absen:manual")
    .text("📍 Ganti Lokasi (WFH)", "absen:location")
    .row();

  if (hasLocationOverride) {
    kb.text("🔄 Lokasi Default", "absen:location:reset");
  }
  return kb.text("❌ Batal", "absen:cancel");
}

/** One-time reply keyboard with native Telegram `requestLocation` button. */
export function buildLocationRequestKeyboard() {
  return new Keyboard().requestLocation("📍 Kirim Lokasi Sekarang").oneTime().resized();
}

/** Cancel inline keyboard shown while awaiting text input from the user. */
export function buildCancelKeyboard() {
  return new InlineKeyboard().text("❌ Batal", "absen:cancel");
}

/** Confirmation inline keyboard for leave requests (`ON_LEAVE`). */
export function buildLeaveKeyboard() {
  return new InlineKeyboard()
    .text("✅ Kirim Izin", "izin:submit")
    .text("✏️ Revisi Alasan", "izin:revise")
    .row()
    .text("📝 Tulis Ulang", "izin:manual")
    .text("❌ Batal", "absen:cancel");
}

/** Inline keyboard for scheduled daily attendance reminder messages. */
export function buildReminderKeyboard() {
  return new InlineKeyboard()
    .text("📝 Buat Laporan Sekarang", "absen:start")
    .row()
    .text("📊 Cek Status", "status:check");
}

/** Action inline keyboard attached to `/status` responses. */
export function buildStatusActionKeyboard({ canSubmit, dryRun }) {
  if (canSubmit) {
    return new InlineKeyboard().text("📝 Buat Laporan Sekarang", "absen:start");
  }
  if (dryRun) {
    return new InlineKeyboard().text("🧪 Simulasi Preview Laporan (Dev)", "absen:simulate:manual");
  }
  return undefined;
}

/** Dev simulation inline keyboard for `/absen`. */
export function buildSimulationKeyboard({ gitConfigured, forceManual, hasPendingNote }) {
  if (hasPendingNote) {
    return new InlineKeyboard()
      .text("🧪 Simulasi (Pakai Catatan Ini)", "absen:simulate:note")
      .row()
      .text("❌ Batal", "absen:cancel");
  }
  if (!forceManual && gitConfigured) {
    return new InlineKeyboard()
      .text("🧪 Simulasi (Cek Commit)", "absen:simulate:git")
      .text("🧪 Simulasi (Manual)", "absen:simulate:manual")
      .row()
      .text("📅 Pilih Tanggal Commit", "absen:simulate:pickdate")
      .text("❌ Batal", "absen:cancel");
  }
  return new InlineKeyboard()
    .text("🧪 Simulasi (Input Manual)", "absen:simulate:manual")
    .row()
    .text("❌ Batal", "absen:cancel");
}

/** Inline keyboard prompting to pick a simulation date when no commits are found. */
export function buildPickSimulationDateKeyboard() {
  return new InlineKeyboard()
    .text("📅 Simulasi Tanggal Lain", "absen:simulate:pickdate")
    .row()
    .text("❌ Batal", "absen:cancel");
}

/** Dev simulation inline keyboard for `/izin`. */
export function buildLeaveSimulationKeyboard({ hasPendingReason }) {
  const actionBtn = hasPendingReason
    ? ["🧪 Simulasi Izin (Pakai Alasan Ini)", "izin:simulate:note"]
    : ["🧪 Simulasi Izin (Input Alasan)", "izin:simulate:manual"];
  return new InlineKeyboard()
    .text(actionBtn[0], actionBtn[1])
    .row()
    .text("❌ Batal", "absen:cancel");
}

function buildPeriodNavKeyboard({ prefix, periodNumber, totalPeriods, secondaryLabel, secondaryCallback }) {
  const kb = new InlineKeyboard();
  let hasNav = false;
  if (periodNumber > 1) {
    kb.text(`⬅️ Periode ${periodNumber - 1}`, `${prefix}:period:${periodNumber - 1}`);
    hasNav = true;
  }
  if (periodNumber < totalPeriods) {
    kb.text(`Periode ${periodNumber + 1} ➡️`, `${prefix}:period:${periodNumber + 1}`);
    hasNav = true;
  }
  if (hasNav) kb.row();
  return kb.text(secondaryLabel, secondaryCallback);
}

/** Period navigation inline keyboard for `/stats`. */
export function buildStatsKeyboard({ periodNumber, totalPeriods }) {
  return buildPeriodNavKeyboard({
    prefix: "stats",
    periodNumber,
    totalPeriods,
    secondaryLabel: "💰 Detail Uang Saku",
    secondaryCallback: `uangsaku:period:${periodNumber}`,
  });
}

/** Period navigation inline keyboard for `/uangsaku`. */
export function buildUangSakuKeyboard({ periodNumber, totalPeriods }) {
  return buildPeriodNavKeyboard({
    prefix: "uangsaku",
    periodNumber,
    totalPeriods,
    secondaryLabel: "📈 Lihat Statistik",
    secondaryCallback: `stats:period:${periodNumber}`,
  });
}

/** Inline keyboard for choosing which active repository's commits to summarize. */
export function buildRepoPickerKeyboard({ repoChoices, totalCommits }) {
  const kb = new InlineKeyboard();
  repoChoices.forEach((choice, idx) => {
    const shortName = String(choice.repo || "").split("/").pop() || choice.repo;
    kb.text(`📦 ${shortName} (${choice.commits.length} commit)`, `absen:repo:${idx}`).row();
  });
  return kb
    .text(`🔀 Gabung Semua Repo (${totalCommits} commit)`, "absen:repo:all")
    .row()
    .text("📝 Input Manual", "absen:manual")
    .text("❌ Batal", "absen:cancel");
}
