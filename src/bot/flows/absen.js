/**
 * @module bot/flows/absen
 * Daily attendance flows (`/absen`, `/manual`): Git commit lookup, multi-repo selection,
 * AI draft generation/revision, `DRY_RUN` simulation, and submission to `POST /attendances/with-daily-log`.
 */

import {
  generateReportFromCommits,
  generateReportFromManualNote,
  reviseReportDraft,
} from "../../ai/summarizer.js";
import { fetchTodayCommits, groupCommitsByRepo, isGitConfigured } from "../../git/index.js";
import { getHome, getMe, submitAttendanceWithDailyLog } from "../../monev/endpoints.js";
import {
  evaluateAttendanceEligibility,
  formatDateId,
  getTodayYmd,
  parseDateInputToYmd,
  validateDailyReport,
} from "../../monev/validator.js";
import {
  buildCancelKeyboard,
  buildDraftKeyboard,
  buildPickSimulationDateKeyboard,
  buildRepoPickerKeyboard,
  buildSimulationKeyboard,
  escapeHtml,
  formatRepoPickerMessage,
} from "../formatters.js";
import { formatLocationLabel, resolveAbsenLocation, sendDraftPreview } from "./location.js";
import {
  fetchParticipantContext,
  getOrInitSimulationDraft,
  guardDryRunSimulation,
  handleIneligibleFlow,
} from "./shared.js";

async function promptActivityNote(
  ctx,
  dateYmd,
  prefixText = "",
  { allowPickSimulationDate = false } = {}
) {
  const header = prefixText ? `${prefixText}\n\n` : "";
  const replyMarkup = allowPickSimulationDate
    ? buildPickSimulationDateKeyboard()
    : buildCancelKeyboard();

  await ctx.reply(
    `${header}📝 Ceritakan secara singkat kegiatan yang Anda kerjakan pada <b>${escapeHtml(formatDateId(dateYmd))}</b>.\nContoh:\n• <i>"bantu rapat evaluasi tim dan menyusun notulen"</i>\n• <i>"rekap data administrasi peserta dan koordinasi dokumen dengan mentor"</i>\n\nBalas pesan ini, nanti saya susunkan 3 isian laporannya untuk Anda tinjau sebelum dikirim.`,
    { parse_mode: "HTML", reply_markup: replyMarkup }
  );
}

async function moveDraftToManualPrompt({ ctx, store, chatId, draftBase, message }) {
  await store.setDraft(chatId, { ...draftBase, step: "awaiting_manual_input" });
  await ctx.reply(message, { reply_markup: buildCancelKeyboard() });
}

async function generateAndPreviewFromCommits({
  ctx,
  chatId,
  baseDraft,
  commits,
  repoLabel,
  store,
  config,
  aiClient = null,
}) {
  const { rejected, report, validation } = await generateReportFromCommits({
    dateYmd: baseDraft.date,
    commits,
    jobRole: baseDraft.jobRole,
    company: baseDraft.company,
    config,
    aiClient,
  });

  if (rejected || !report) {
    await moveDraftToManualPrompt({
      ctx,
      store,
      chatId,
      draftBase: baseDraft,
      message: "⚠️ Itu bukan catatan aktivitas magang. Tulis apa yang kamu kerjakan hari ini.",
    });
    return;
  }

  const labelPrefix = repoLabel ? `Commit Git (${repoLabel})` : "Commit Git";
  const draftState = {
    ...baseDraft,
    step: "awaiting_confirm",
    sourceLabel: baseDraft.isSimulation ? `${labelPrefix} [Simulasi Dev]` : labelPrefix,
    commitsCount: commits.length,
    report,
  };
  await store.setDraft(chatId, draftState);
  await sendDraftPreview({ ctx, draftState, store, config, validation });
}

async function runAbsenPipeline({
  ctx,
  chatId,
  dateYmd,
  jobRole,
  company,
  participantId,
  store,
  config,
  forceManual = false,
  initialNote = "",
  isSimulation = false,
  fetchCommitsImpl = fetchTodayCommits,
  aiClient = null,
}) {
  const baseDraft = {
    step: "awaiting_manual_input",
    date: dateYmd,
    jobRole,
    company,
    participantId,
    isSimulation,
  };
  const cleanNote = String(initialNote || "").trim();

  if (cleanNote) {
    await handleManualNoteInput({ ctx, note: cleanNote, draftState: baseDraft, store, config, aiClient });
    return;
  }

  if (forceManual || !isGitConfigured(config)) {
    await store.setDraft(chatId, baseDraft);
    await promptActivityNote(ctx, dateYmd);
    return;
  }

  const result = await fetchCommitsImpl({ dateYmd, config });
  const commits = result.commits || [];
  const byRepo = result.byRepo || groupCommitsByRepo(commits);
  const gitWarnings = result.warnings || [];

  if (commits.length === 0 || byRepo.length === 0) {
    await store.setDraft(chatId, baseDraft);
    const extraWarn =
      gitWarnings.length > 0
        ? `\n\n<i>Catatan Git:</i>\n${gitWarnings.map((w) => `• ${escapeHtml(w)}`).join("\n")}`
        : "";
    await promptActivityNote(
      ctx,
      dateYmd,
      `📭 Belum ada commit yang ditemukan pada tanggal <b>${escapeHtml(formatDateId(dateYmd))}</b>.${extraWarn}`,
      { allowPickSimulationDate: isSimulation && config.absen.dryRun }
    );
    return;
  }

  if (byRepo.length >= 2) {
    await store.setDraft(chatId, {
      ...baseDraft,
      step: "awaiting_repo_choice",
      repoChoices: byRepo,
    });
    await ctx.reply(
      formatRepoPickerMessage({ date: dateYmd, repoChoices: byRepo, warnings: gitWarnings }),
      {
        parse_mode: "HTML",
        reply_markup: buildRepoPickerKeyboard({ repoChoices: byRepo, totalCommits: commits.length }),
      }
    );
    return;
  }

  const singleRepo = byRepo[0];
  await ctx.reply(
    `🔎 Ditemukan <b>${singleRepo.commits.length}</b> commit di <b>${escapeHtml(singleRepo.repo)}</b> pada <code>${escapeHtml(formatDateId(dateYmd))}</code>. Menyusun laporan harian...`,
    { parse_mode: "HTML" }
  );

  await generateAndPreviewFromCommits({
    ctx,
    chatId,
    baseDraft,
    commits: singleRepo.commits,
    repoLabel: singleRepo.repo,
    store,
    config,
    aiClient,
  });
}

/** Handles inline button selection when 2+ repositories have commits today. */
export async function handleRepoSelection({ ctx, choiceKey, store, config, aiClient = null }) {
  const chatId = ctx.chat.id;
  const draftState = await store.getDraft(chatId);

  if (!draftState || draftState.step !== "awaiting_repo_choice" || !Array.isArray(draftState.repoChoices)) {
    await ctx.reply("ℹ️ Tidak ada pilihan repo yang sedang aktif. Jalankan /absen untuk memindai ulang.");
    return;
  }

  let selectedCommits;
  let repoLabel;

  if (choiceKey === "all") {
    selectedCommits = draftState.repoChoices.flatMap((c) => c.commits);
    repoLabel = `${draftState.repoChoices.length} repo`;
  } else {
    const idx = Number(choiceKey);
    const chosen = Number.isInteger(idx) ? draftState.repoChoices[idx] : null;
    if (!chosen) {
      await ctx.reply("⚠️ Pilihan repo tidak valid atau sudah kedaluwarsa. Jalankan /absen ulang.");
      return;
    }
    selectedCommits = chosen.commits;
    repoLabel = chosen.repo;
  }

  await ctx.reply(
    `🤖 Menyusun laporan harian dari <b>${selectedCommits.length}</b> commit (<b>${escapeHtml(repoLabel)}</b>)...`,
    { parse_mode: "HTML" }
  );

  const { repoChoices: _discarded, ...cleanBase } = draftState;
  await generateAndPreviewFromCommits({
    ctx,
    chatId,
    baseDraft: cleanBase,
    commits: selectedCommits,
    repoLabel,
    store,
    config,
    aiClient,
  });
}

/** Starts the `/absen` (or `/manual`) attendance flow. */
export async function startAbsenFlow({
  ctx,
  monev,
  store,
  config,
  forceManual = false,
  initialNote = "",
  fetchCommitsImpl = fetchTodayCommits,
  aiClient = null,
}) {
  const chatId = ctx.chat.id;
  await ctx.reply("⏳ Mengecek status absen hari ini di MagangHub Monev...");

  const { home, surveys, warnings, dateYmd, jobRole, company, participantId } =
    await fetchParticipantContext({ monev, config, includeWarnings: true });

  const cleanNote = String(initialNote || "").trim();
  const parsedSimDate = config.absen.dryRun ? parseDateInputToYmd(cleanNote) : null;

  if (parsedSimDate) {
    await ctx.reply(
      `🧪 Mode dev: menjalankan simulasi commit untuk tanggal <code>${escapeHtml(formatDateId(parsedSimDate))}</code> (aman, tidak mengirim POST ke Monev).`,
      { parse_mode: "HTML" }
    );
    await runAbsenPipeline({
      ctx,
      chatId,
      dateYmd: parsedSimDate,
      jobRole,
      company,
      participantId,
      store,
      config,
      forceManual: false,
      isSimulation: true,
      fetchCommitsImpl,
      aiClient,
    });
    return;
  }

  const eligibility = evaluateAttendanceEligibility({ home, surveys, warnings });
  if (!eligibility.canSubmit) {
    await handleIneligibleFlow({
      ctx,
      store,
      eligibility,
      config,
      draftPayload: {
        step: "awaiting_simulation",
        date: dateYmd,
        jobRole,
        company,
        participantId,
        pendingNote: cleanNote,
        isSimulation: true,
      },
      promptText:
        "Anda tetap bisa mencoba penyusunan laporan di mode dev lewat tombol di bawah (aman, tidak mengirim POST ke Monev):",
      keyboard: buildSimulationKeyboard({
        gitConfigured: isGitConfigured(config),
        forceManual,
        hasPendingNote: Boolean(cleanNote),
      }),
    });
    return;
  }

  await runAbsenPipeline({
    ctx,
    chatId,
    dateYmd,
    jobRole,
    company,
    participantId,
    store,
    config,
    forceManual,
    initialNote: cleanNote,
    isSimulation: false,
    fetchCommitsImpl,
    aiClient,
  });
}

/** Runs the dev simulation for `/absen` and `/manual` when `DRY_RUN=true`. */
export async function startSimulatedAbsenFlow({
  ctx,
  monev,
  store,
  config,
  mode,
  fetchCommitsImpl = fetchTodayCommits,
  aiClient = null,
}) {
  const allowed = await guardDryRunSimulation({
    ctx,
    config,
    message: "⚠️ Simulasi preview laporan hanya dapat dijalankan saat mode <code>DRY_RUN=true</code>.",
  });
  if (!allowed) return;

  const chatId = ctx.chat.id;
  const draftState = await getOrInitSimulationDraft({
    monev,
    store,
    config,
    chatId,
    step: "awaiting_simulation",
    pendingFields: { pendingNote: "" },
  });

  await runAbsenPipeline({
    ctx,
    chatId,
    dateYmd: draftState.date,
    jobRole: draftState.jobRole || "Peserta Magang",
    company: draftState.company || "",
    participantId: draftState.participantId || null,
    store,
    config,
    forceManual: mode === "manual",
    initialNote: mode === "note" ? draftState.pendingNote || "" : "",
    isSimulation: true,
    fetchCommitsImpl,
    aiClient,
  });
}

/** Prompts the user to enter a date for simulated Git commit lookup (`DRY_RUN=true`). */
export async function promptSimulationDate({ ctx, store, config }) {
  const allowed = await guardDryRunSimulation({
    ctx,
    config,
    message: "⚠️ Simulasi pilih tanggal hanya tersedia saat mode <code>DRY_RUN=true</code>.",
  });
  if (!allowed) return;

  const chatId = ctx.chat.id;
  const existing = (await store.getDraft(chatId)) || {};
  await store.setDraft(chatId, {
    ...existing,
    step: "awaiting_simulation_date",
    date: existing.date || getTodayYmd(new Date(), config.timezone),
    isSimulation: true,
  });

  await ctx.reply(
    "📅 Ketik tanggal commit yang ingin disimulasikan dengan format <code>DD-MM-YYYY</code> (contoh: <code>22-12-2026</code>).",
    { parse_mode: "HTML", reply_markup: buildCancelKeyboard() }
  );
}

/** Parses a simulated date input and runs the commit pipeline for that date. */
export async function handleSimulationDateInput({
  ctx,
  dateText,
  draftState,
  monev,
  store,
  config,
  fetchCommitsImpl = fetchTodayCommits,
  aiClient = null,
}) {
  const allowed = await guardDryRunSimulation({
    ctx,
    config,
    store,
    message: "⚠️ Simulasi pilih tanggal hanya tersedia saat mode <code>DRY_RUN=true</code>.",
  });
  if (!allowed) return;

  const parsedYmd = parseDateInputToYmd(dateText);
  if (!parsedYmd) {
    await ctx.reply(
      "⚠️ Format tanggal tidak valid. Ketik dengan format <code>DD-MM-YYYY</code>, contoh: <code>22-12-2026</code>.",
      { parse_mode: "HTML", reply_markup: buildCancelKeyboard() }
    );
    return;
  }

  let { jobRole, company, participantId } = draftState || {};
  if (!jobRole && monev) {
    const me = await getMe(monev).catch(() => null);
    jobRole = me?.job_role || "Peserta Magang";
    company = me?.internship_company || "";
    participantId = me?.id || null;
  }

  await runAbsenPipeline({
    ctx,
    chatId: ctx.chat.id,
    dateYmd: parsedYmd,
    jobRole: jobRole || "Peserta Magang",
    company: company || "",
    participantId: participantId || null,
    store,
    config,
    forceManual: false,
    isSimulation: true,
    fetchCommitsImpl,
    aiClient,
  });
}

/** Processes a manual activity note (`awaiting_manual_input`) into an AI draft preview. */
export async function handleManualNoteInput({ ctx, note, draftState, store, config, aiClient = null }) {
  const chatId = ctx.chat.id;
  const sourceLabel = isGitConfigured(config) ? "Input Manual" : "Catatan Kegiatan";
  await ctx.reply("🤖 Menyusun 3 field laporan harian dari catatan Anda...");

  const { rejected, report, validation } = await generateReportFromManualNote({
    dateYmd: draftState.date,
    note,
    jobRole: draftState.jobRole,
    company: draftState.company,
    config,
    aiClient,
  });

  if (rejected || !report) {
    await moveDraftToManualPrompt({
      ctx,
      store,
      chatId,
      draftBase: draftState,
      message: "⚠️ Itu bukan catatan aktivitas magang. Tulis apa yang kamu kerjakan hari ini.",
    });
    return;
  }

  const nextDraft = {
    ...draftState,
    step: "awaiting_confirm",
    sourceLabel,
    commitsCount: 0,
    report,
  };
  await store.setDraft(chatId, nextDraft);
  await sendDraftPreview({ ctx, draftState: nextDraft, store, config, validation });
}

/** Processes revision instructions (`awaiting_revision_note`) and updates the draft preview. */
export async function handleRevisionInput({ ctx, revisionNote, draftState, store, config, aiClient = null }) {
  await ctx.reply("🤖 Memperbarui draft laporan sesuai instruksi revisi Anda...");

  const { rejected, report, validation } = await reviseReportDraft({
    dateYmd: draftState.date,
    currentDraft: draftState.report,
    revisionNote,
    jobRole: draftState.jobRole,
    company: draftState.company,
    config,
    aiClient,
  });

  if (rejected || !report) {
    await ctx.reply(
      "⚠️ Itu bukan arahan revisi atau catatan aktivitas magang. Kirim revisi yang berkaitan dengan laporan hari ini, atau tekan Batal.",
      { reply_markup: buildCancelKeyboard() }
    );
    return;
  }

  const nextDraft = {
    ...draftState,
    step: "awaiting_confirm",
    sourceLabel: draftState.sourceLabel?.includes("(Revisi)")
      ? draftState.sourceLabel
      : `${draftState.sourceLabel || "Draft"} (Revisi)`,
    report,
  };
  await store.setDraft(ctx.chat.id, nextDraft);
  await sendDraftPreview({ ctx, draftState: nextDraft, store, config, validation });
}

/** Re-validates the draft and submits attendance + daily log (or simulates under `DRY_RUN`). */
export async function submitConfirmedAbsen({ ctx, monev, store, config }) {
  const chatId = ctx.chat.id;
  const draftState = await store.getDraft(chatId);

  if (!draftState || draftState.step !== "awaiting_confirm" || !draftState.report) {
    await ctx.reply("ℹ️ Tidak ada draft laporan aktif. Jalankan /absen untuk memulai.");
    return;
  }

  const validation = validateDailyReport(draftState.report);
  if (!validation.valid) {
    await ctx.reply(
      `⚠️ Draft belum bisa dikirim:\n${validation.errors.map((e) => `• ${escapeHtml(e)}`).join("\n")}\n\nTekan <b>Revisi Draft</b> terlebih dahulu.`,
      { parse_mode: "HTML", reply_markup: buildDraftKeyboard({ gitConfigured: isGitConfigured(config) }) }
    );
    return;
  }

  const resolvedLoc = await resolveAbsenLocation({ chatId, draftState, store, config });
  const payload = {
    date: draftState.date,
    ...draftState.report,
    latitude: resolvedLoc.latitude,
    longitude: resolvedLoc.longitude,
  };

  if (config.absen.dryRun || draftState.isSimulation) {
    await store.clearDraft(chatId);
    const missingCoordWarn =
      payload.latitude === undefined || payload.longitude === undefined
        ? "\n⚠️ <i>Koordinat lokasi belum diisi (kirim Location pin atau isi ABSEN_LATITUDE/LONGITUDE sebelum mengubah DRY_RUN=false).</i>"
        : "";
    await ctx.reply(
      `🧪 <b>DRY_RUN selesai</b> (tidak ada POST dikirim ke Monev).\nEndpoint target: <code>POST /attendances/with-daily-log</code>\nTanggal: <code>${escapeHtml(formatDateId(payload.date))}</code>\nLokasi: ${escapeHtml(formatLocationLabel(resolvedLoc))}${missingCoordWarn}\n\nUbah <code>DRY_RUN=false</code> jika sudah siap mengirim absen nyata.`,
      { parse_mode: "HTML" }
    );
    return;
  }

  const latestHome = await getHome(monev);
  if (latestHome?.has_attendance) {
    await store.clearDraft(chatId);
    await ctx.reply(
      `✅ Absen untuk <b>${escapeHtml(formatDateId(latestHome.date))}</b> ternyata sudah tercatat sebelumnya.`,
      { parse_mode: "HTML" }
    );
    return;
  }

  if (payload.latitude === undefined || payload.longitude === undefined) {
    await ctx.reply(
      "⚠️ <b>Koordinat lokasi belum tersedia.</b>\nKirim pin <b>Location</b> Telegram Anda (tekan <b>📍 Ganti Lokasi (WFH)</b>) atau isi <code>ABSEN_LATITUDE</code> &amp; <code>ABSEN_LONGITUDE</code> di environment variable, lalu tekan <b>✅ Kirim Absen</b> lagi.",
      {
        parse_mode: "HTML",
        reply_markup: buildDraftKeyboard({
          gitConfigured: isGitConfigured(config),
          hasLocationOverride: resolvedLoc.source === "telegram",
        }),
      }
    );
    return;
  }

  await ctx.reply("🚀 Mengirim kehadiran dan laporan harian ke MagangHub Monev...");

  try {
    await submitAttendanceWithDailyLog(monev, payload);
  } catch (err) {
    const checkHome = await getHome(monev).catch(() => null);
    if (checkHome?.has_attendance) {
      await store.clearDraft(chatId);
      await ctx.reply(
        `✅ Kehadiran dan laporan harian untuk <b>${escapeHtml(formatDateId(draftState.date))}</b> berhasil tercatat di Monev (terverifikasi setelah gangguan jaringan).`,
        { parse_mode: "HTML" }
      );
      return;
    }
    throw err;
  }

  await store.clearDraft(chatId);
  const verifiedHome = await getHome(monev).catch(() => null);
  const verifiedNote = verifiedHome?.has_attendance
    ? "Status <code>has_attendance=true</code> terverifikasi."
    : "Silakan cek /status untuk memastikan.";

  await ctx.reply(
    `✅ <b>Kehadiran & laporan harian (${escapeHtml(formatDateId(draftState.date))}) berhasil dikirim!</b>\n${verifiedNote}`,
    { parse_mode: "HTML" }
  );
}
