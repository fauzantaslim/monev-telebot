/**
 * @module utils/currency
 * Indonesian Rupiah formatting and parsing helpers.
 */

/** Formats an integer amount as Indonesian Rupiah (e.g., `Rp 4.426.267`). */
export function formatRupiah(amount) {
  return `Rp ${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Math.floor(amount))}`;
}

/** Parses a stipend input string (e.g., `"Rp 5.729.876"`) into a positive integer or `null`. */
export function parseRupiahInput(raw) {
  const cleaned = String(raw ?? "")
    .trim()
    .replace(/^rp\.?\s*/i, "")
    .replace(/[.,\s]/g, "");
  if (!/^\d+$/.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}
