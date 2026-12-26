/**
 * @module utils/date
 * Date conversion, IANA timezone, and UTC calendar calculation helpers.
 */

export function extractYmd(isoOrYmd) {
  if (!isoOrYmd) return null;
  const match = String(isoOrYmd).match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : null;
}

export function parseYmdParts(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  return { y, m, d };
}

export function formatUtcYmd(date) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function daysInUtcMonth(year, month1Based) {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

export function addMonthsClampedYmd(ymd, offsetMonths) {
  const { y, m, d } = parseYmdParts(ymd);
  const totalMonths = y * 12 + (m - 1) + offsetMonths;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  const clampedDay = Math.min(d, daysInUtcMonth(targetYear, targetMonth));
  return `${targetYear}-${String(targetMonth).padStart(2, "0")}-${String(clampedDay).padStart(2, "0")}`;
}

export function addDaysYmd(ymd, deltaDays) {
  const { y, m, d } = parseYmdParts(ymd);
  return formatUtcYmd(new Date(Date.UTC(y, m - 1, d + deltaDays)));
}

/** Converts `YYYY-MM-DD` (or ISO string) to `DD-MM-YYYY` display format. */
export function formatDateId(isoOrYmd) {
  if (!isoOrYmd) return "-";
  const str = String(isoOrYmd).trim();
  const ymd = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (ymd) return `${ymd[3]}-${ymd[2]}-${ymd[1]}`;
  return str;
}

/** Parses `DD-MM-YYYY` or `YYYY-MM-DD` input into canonical `YYYY-MM-DD`. */
export function parseDateInputToYmd(raw) {
  const trimmed = String(raw || "").trim();
  const dmy = trimmed.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  const ymd = dmy
    ? `${dmy[3]}-${dmy[2]}-${dmy[1]}`
    : /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
      ? trimmed
      : null;

  if (!ymd) return null;
  const parsed = new Date(`${ymd}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== ymd) {
    return null;
  }
  return ymd;
}

function getDateTimePartsMap(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  return Object.fromEntries(parts.map((p) => [p.type, p.value]));
}

function getTimeZoneOffsetMs(utcDate, timeZone) {
  const m = getDateTimePartsMap(utcDate, timeZone);
  const localAsUtc = Date.UTC(
    Number(m.year),
    Number(m.month) - 1,
    Number(m.day),
    Number(m.hour),
    Number(m.minute),
    Number(m.second)
  );
  return localAsUtc - utcDate.getTime();
}

/** Converts a `YYYY-MM-DD` date in an IANA timezone into UTC ISO start/end boundaries. */
export function getDateRangeInTimeZone(dateYmd, timeZone = "Asia/Jakarta") {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateYmd)) {
    throw new Error(`Format tanggal tidak valid: ${dateYmd}`);
  }

  const [year, month, day] = dateYmd.split("-").map(Number);
  const toUtcIso = (h, min, s) => {
    const guess = new Date(Date.UTC(year, month - 1, day, h, min, s));
    return new Date(guess.getTime() - getTimeZoneOffsetMs(guess, timeZone)).toISOString();
  };

  return {
    sinceIso: toUtcIso(0, 0, 0),
    untilIso: toUtcIso(23, 59, 59),
  };
}

/** Compatibility alias for `Asia/Jakarta` date boundaries. */
export function getWibDateRange(dateYmd) {
  return getDateRangeInTimeZone(dateYmd, "Asia/Jakarta");
}

/** Returns today's date in the given IANA timezone formatted as `YYYY-MM-DD`. */
export function getTodayYmd(now = new Date(), timeZone = "Asia/Jakarta") {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Formats an ISO timestamp as `DD-MM-YYYY HH:mm` in the given IANA timezone. */
export function formatIsoDateTime(isoString, timeZone = "Asia/Jakarta") {
  if (!isoString) return "-";
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return String(isoString);
  const m = getDateTimePartsMap(d, timeZone);
  return `${m.day}-${m.month}-${m.year} ${m.hour}:${m.minute}`;
}
