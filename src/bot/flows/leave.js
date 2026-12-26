/**
 * @module bot/flows/leave
 * Leave request flow (`/izin`): AI-assisted reason drafting, revision, `DRY_RUN` simulation, and submission.
 */

import { generateLeaveReason, reviseLeaveReason } from "../../ai/summarizer.js";
import { getHome, submitLeave } from "../../monev/endpoints.js";
import { evaluateAttendanceEligibility, formatDateId } from "../../monev/validator.js";
import {
  buildCancelKeyboard,
  buildLeaveKeyboard,
  buildLeaveSimulationKeyboard,
  escapeHtml,
  formatLeavePreview,
} from "../formatters.js";
import {
  fetchParticipantContext,
  getOrInitSimulationDraft,
  guardDryRunSimulation,
  handleIneligibleFlow,
} from "./shared.js";

async function promptLeaveReasonNote(ctx, dateYmd, prefixText = "") {
  const header = prefixText ? `${prefixText}\n\n` : "";
  await ctx.reply(
    `${header}📝 Ceritakan secara singkat alasan izin tidak hadir Anda pada <b>${escapeHtml(formatDateId(dateYmd))}</b>.\nContoh:\n• <i>"Sakit demam dan perlu istirahat"</i>\n• <i>"Mengikuti gladi resik wisuda di kampus"</i>\n\nBalas pesan ini, nanti saya susunkan teks permohonan izinnya untuk Anda tinjau sebelum dikirim.`,
    { parse_mode: "HTML", reply_markup: buildCancelKeyboard() }
  );
}

async function saveAndPreviewLeave({ ctx, store, draftState, leaveReason, config, isRevision = false }) {
  const nextDraft = { ...draftState, step: "awaiting_leave_confirm", leaveReason };
  await store.setDraft(ctx.chat.id, nextDraft);
  await ctx.reply(
    formatLeavePreview({
      date: nextDraft.date,
      leaveReason,
      dryRun: config.absen.dryRun || Boolean(nextDraft.isSimulation),
      isRevision,
    }),
    { parse_mode: "HTML", reply_markup: buildLeaveKeyboard() }
  );
}

/** Processes a short leave note into a polite `ON_LEAVE` draft preview. */
export async function handleLeaveReasonInput({
  ctx,
  reason,
  draftState,
  store,
  config,
  aiClient = null,
}) {
  const chatId = ctx.chat.id;
  await ctx.reply("⏳ Menyusun teks permohonan izin dari catatan Anda...");

  const { rejected, leaveReason } = await generateLeaveReason({
    dateYmd: draftState.date,
    reason,
    jobRole: draftState.jobRole,
    company: draftState.company,
    config,
    aiClient,
  });

  if (rejected || !leaveReason) {
    await store.setDraft(chatId, { ...draftState, step: "awaiting_leave_input" });
    await ctx.reply(
      "⚠️ Itu bukan alasan izin tidak hadir yang valid. Jelaskan singkat keperluan atau kendala Anda hari ini.",
      { reply_markup: buildCancelKeyboard() }
    );
    return;
  }

  await saveAndPreviewLeave({ ctx, store, draftState, leaveReason, config });
}

/** Processes leave reason revision instructions (`awaiting_leave_revision`). */
export async function handleLeaveRevisionInput({
  ctx,
  revisionNote,
  draftState,
  store,
  config,
  aiClient = null,
}) {
  await ctx.reply("⏳ Memperbarui draft alasan izin sesuai arahan Anda...");

  const { rejected, leaveReason } = await reviseLeaveReason({
    dateYmd: draftState.date,
    currentReason: draftState.leaveReason,
    revisionNote,
    jobRole: draftState.jobRole,
    company: draftState.company,
    config,
    aiClient,
  });

  if (rejected || !leaveReason) {
    await ctx.reply(
      "⚠️ Itu bukan arahan revisi atau alasan izin yang valid. Kirim revisi terkait permohonan izin Anda, atau tekan Batal.",
      { reply_markup: buildCancelKeyboard() }
    );
    return;
  }

  await saveAndPreviewLeave({ ctx, store, draftState, leaveReason, config, isRevision: true });
}

/** Starts the leave request flow (`/izin [reason]`). */
export async function startLeaveFlow({
  ctx,
  reason = "",
  monev,
  store,
  config,
  aiClient = null,
}) {
  const chatId = ctx.chat.id;
  const cleanReason = String(reason || "").trim();

  const { home, surveys, warnings, dateYmd, jobRole, company, participantId } =
    await fetchParticipantContext({ monev, config, includeWarnings: true });

  const eligibility = evaluateAttendanceEligibility({ home, surveys, warnings });
  if (!eligibility.canSubmit) {
    await handleIneligibleFlow({
      ctx,
      store,
      eligibility,
      config,
      draftPayload: {
        step: "awaiting_leave_simulation",
        date: dateYmd,
        participantId,
        jobRole,
        company,
        pendingReason: cleanReason,
        isSimulation: true,
      },
      promptText:
        "Anda tetap bisa mencoba penyusunan teks izin di mode dev lewat tombol di bawah (aman, tidak mengirim POST ke Monev):",
      keyboard: buildLeaveSimulationKeyboard({ hasPendingReason: Boolean(cleanReason) }),
    });
    return;
  }

  const baseDraft = {
    step: "awaiting_leave_input",
    date: dateYmd,
    participantId,
    jobRole,
    company,
    isSimulation: false,
  };

  if (!cleanReason) {
    await store.setDraft(chatId, baseDraft);
    await promptLeaveReasonNote(ctx, dateYmd);
    return;
  }

  await handleLeaveReasonInput({
    ctx,
    reason: cleanReason,
    draftState: baseDraft,
    store,
    config,
    aiClient,
  });
}

/** Runs the dev simulation for `/izin` when `DRY_RUN=true`. */
export async function startSimulatedLeaveFlow({
  ctx,
  monev,
  store,
  config,
  mode,
  aiClient = null,
}) {
  const allowed = await guardDryRunSimulation({
    ctx,
    config,
    message: "⚠️ Simulasi pengajuan izin hanya dapat dijalankan saat mode <code>DRY_RUN=true</code>.",
  });
  if (!allowed) return;

  const chatId = ctx.chat.id;
  const draftState = await getOrInitSimulationDraft({
    monev,
    store,
    config,
    chatId,
    step: "awaiting_leave_simulation",
    pendingFields: { pendingReason: "" },
  });

  const baseDraft = { ...draftState, step: "awaiting_leave_input", isSimulation: true };
  if (mode === "note" && draftState.pendingReason) {
    await handleLeaveReasonInput({
      ctx,
      reason: draftState.pendingReason,
      draftState: baseDraft,
      store,
      config,
      aiClient,
    });
    return;
  }

  await store.setDraft(chatId, baseDraft);
  await promptLeaveReasonNote(
    ctx,
    draftState.date,
    "🧪 <b>Mode Dev:</b> simulasi pengajuan izin (tidak mengirim POST ke Monev)."
  );
}

/** Submits the confirmed `ON_LEAVE` request (or simulates under `DRY_RUN`). */
export async function submitConfirmedLeave({ ctx, monev, store, config }) {
  const chatId = ctx.chat.id;
  const draftState = await store.getDraft(chatId);
  if (!draftState || draftState.step !== "awaiting_leave_confirm") {
    await ctx.reply("ℹ️ Tidak ada pengajuan izin yang menunggu konfirmasi.");
    return;
  }

  if (config.absen.dryRun || draftState.isSimulation) {
    await store.clearDraft(chatId);
    await ctx.reply(
      `🧪 <b>DRY_RUN izin selesai</b> (tidak mengirim POST /attendances).\nTanggal: <code>${escapeHtml(formatDateId(draftState.date))}</code>\nAlasan: ${escapeHtml(draftState.leaveReason)}`,
      { parse_mode: "HTML" }
    );
    return;
  }

  const latestHome = await getHome(monev);
  if (latestHome?.has_attendance) {
    await store.clearDraft(chatId);
    await ctx.reply(`✅ Kehadiran untuk <b>${escapeHtml(formatDateId(latestHome.date))}</b> sudah tercatat.`, {
      parse_mode: "HTML",
    });
    return;
  }

  await submitLeave(monev, {
    participantId: draftState.participantId,
    date: draftState.date,
    leaveReason: draftState.leaveReason,
  });
  await store.clearDraft(chatId);
  await ctx.reply(`✅ Izin untuk <b>${escapeHtml(formatDateId(draftState.date))}</b> berhasil dikirim.`, {
    parse_mode: "HTML",
  });
}
