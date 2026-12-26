/**
 * @module bot/flows/settings
 * Chat-based user configuration commands (`/setgaji` and `/settoken`).
 */

import { formatRupiah, parseRupiahInput } from "../../monev/periods.js";
import { getTodayYmd } from "../../monev/validator.js";
import { buildCancelKeyboard, escapeHtml } from "../formatters.js";

/** Updates and verifies `monev_refresh_token` in Redis via `/auth/refresh`. */
export async function applyRefreshTokenUpdate({ ctx, monev, store, rawToken }) {
  const newToken = String(rawToken || "")
    .trim()
    .replace(/^monev_refresh_token=/i, "")
    .replace(/^["']|["']$/g, "")
    .trim();

  if (!newToken || newToken.split(".").length !== 3) {
    await ctx.reply(
      "⚠️ Format token tidak valid (harus JWT 3 bagian). Pastikan Anda menyalin nilai cookie <code>monev_refresh_token</code> secara utuh, lalu kirim lagi atau tekan /batal.",
      { parse_mode: "HTML", reply_markup: buildCancelKeyboard() }
    );
    return;
  }

  await monev.updateRefreshToken(newToken);
  await store.clearDraft(ctx.chat.id);
  await ctx.reply(
    "✅ Cookie <code>monev_refresh_token</code> berhasil diperbarui dan diverifikasi lewat <code>/auth/refresh</code>.",
    { parse_mode: "HTML" }
  );
}

/** Handles `/setgaji [amount|reset]` for stipend estimation rate configuration. */
export async function handleSetGajiCommand({ ctx, store, config }) {
  const raw = String(ctx.match || "").trim();
  if (!raw) {
    const storedRate = await store.getUangSakuRate();
    const activeRate = storedRate ?? config.uangSakuRate ?? null;
    const sourceNote = storedRate
      ? "disimpan via /setgaji"
      : config.uangSakuRate
        ? "dari env UANG_SAKU_RATE"
        : "belum diset";
    await ctx.reply(
      [
        "💵 <b>Tarif Uang Saku Bulanan</b>",
        `Saat ini: <b>${activeRate ? escapeHtml(formatRupiah(activeRate)) : "Belum diatur"}</b> <i>(${sourceNote})</i>`,
        "",
        "Cara mengubah:",
        "• <code>/setgaji 5729876</code> (atau <code>/setgaji Rp 5.729.876</code>)",
        "• <code>/setgaji reset</code> (hapus override &amp; kembali ke env)",
      ].join("\n"),
      { parse_mode: "HTML" }
    );
    return;
  }

  if (raw.toLowerCase() === "reset") {
    await store.setUangSakuRate(null);
    const fallback = config.uangSakuRate
      ? `Kembali memakai <code>UANG_SAKU_RATE</code> (${escapeHtml(formatRupiah(config.uangSakuRate))}).`
      : "Tarif estimasi dikosongkan.";
    await ctx.reply(`🗑️ Override tarif dihapus. ${fallback}`, { parse_mode: "HTML" });
    return;
  }

  const parsed = parseRupiahInput(raw);
  if (!parsed) {
    await ctx.reply(
      "⚠️ Nominal tidak valid. Kirim angka bulat positif, misal: <code>/setgaji 5729876</code>",
      { parse_mode: "HTML" }
    );
    return;
  }

  await store.setUangSakuRate(parsed);
  await ctx.reply(
    `✅ Tarif uang saku bulanan diset ke <b>${escapeHtml(formatRupiah(parsed))}</b>.\nCoba jalankan /uangsaku atau /stats untuk melihat estimasinya.`,
    { parse_mode: "HTML" }
  );
}

/** Handles `/settoken [cookie]` for refreshing the Monev session token. */
export async function handleSetTokenCommand({ ctx, monev, store, config }) {
  const newToken = String(ctx.match || "").trim();
  if (newToken) {
    await ctx.deleteMessage().catch(() => {});
    await applyRefreshTokenUpdate({ ctx, monev, store, rawToken: newToken });
    return;
  }

  await store.setDraft(ctx.chat.id, {
    step: "awaiting_refresh_token",
    date: getTodayYmd(new Date(), config.timezone),
  });
  await ctx.reply(
    [
      "🔐 <b>Perbarui Sesi Monev (<code>monev_refresh_token</code>)</b>",
      "",
      "1. Buka Chrome <b>Incognito</b> &amp; login ke <code>monev.maganghub.kemnaker.go.id</code>.",
      "2. Buka DevTools → <b>Application → Cookies → <code>monev-api.maganghub.kemnaker.go.id</code></b>.",
      "3. Salin value <code>monev_refresh_token</code>, lalu tutup jendela Incognito tanpa klik Logout.",
      "4. <b>Balas pesan ini</b> dengan nilai cookie tersebut, atau kirim satu baris pakai <code>/settoken</code> (pesan Anda otomatis dihapus setelah terbaca).",
      "",
      "<b>Contoh:</b>",
      "• Balas langsung: <code>eyJ0eXAiOiJKV1Qi...</code>",
      "• Atau satu baris: <code>/settoken eyJ0eXAiOiJKV1Qi...</code>",
    ].join("\n"),
    { parse_mode: "HTML", reply_markup: buildCancelKeyboard() }
  );
}
