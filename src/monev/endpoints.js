/**
 * @module monev/endpoints
 * Endpoint wrappers for MagangHub Monev (`https://monev-api.maganghub.kemnaker.go.id/api/v1`).
 */

async function getData(client, path, query) {
  const res = await client.request(path, query ? { query } : undefined);
  return res?.data ?? res;
}

async function getList(client, path, query) {
  const res = await client.request(path, query ? { query } : undefined);
  return Array.isArray(res?.data) ? res.data : [];
}

/** Fetches the authenticated participant profile (`GET /users/me`). */
export const getMe = (client) => getData(client, "/users/me");

/** Fetches today's attendance status (`GET /users/me/home`). */
export const getHome = (client) => getData(client, "/users/me/home");

/** Fetches server UTC time (`GET /system/time`). */
export const getSystemTime = (client) => getData(client, "/system/time");

/** Fetches participant surveys (`GET /surveys`), including `blocks_attendance` flags. */
export const getSurveys = (client) => getList(client, "/surveys");

/** Fetches active absence warnings (`GET /participant-absence-warnings/me`). */
export const getAbsenceWarnings = (client) => getList(client, "/participant-absence-warnings/me");

/** Fetches attendance records within a date range (`GET /attendances`). */
export function getAttendances(client, { participantId, startDate, endDate, limit = 100 }) {
  return client.request("/attendances", {
    query: { participant_id: participantId, start_date: startDate, end_date: endDate, limit },
  });
}

/** Fetches daily logs for a target month (`GET /daily-logs`). */
export function getDailyLogs(client, { participantId, date, limit = 100 }) {
  return getList(client, "/daily-logs", { participant_id: participantId, date, limit });
}

/** Fetches monthly evaluations across all periods (`GET /monthly-reports`). */
export function getMonthlyReports(client, { participantId }) {
  return getList(client, "/monthly-reports", { participant_id: participantId });
}

/** Fetches stipend payment claims for a given period (`GET /payment/claims`). */
export function getPaymentClaims(client, { periodStart }) {
  return getList(client, "/payment/claims", { period_start: periodStart });
}

/** Fetches stipend claim detail including `calculation_snapshot` (`GET /payment/claims/{id}`). */
export function getPaymentClaimDetail(client, claimId) {
  return getData(client, `/payment/claims/${claimId}`);
}

/** Checks stipend claim submission readiness (`GET /payment/claims/readiness`). */
export function getPaymentReadiness(client, { participantId, scheduleId, periodStart }) {
  return getData(client, "/payment/claims/readiness", {
    participant_id: participantId,
    schedule_id: scheduleId,
    period_start: periodStart,
  });
}

/** Fetches all national & force majeure holidays (`GET /holidays`). */
export async function getHolidays(client, { limit = 100, maxPages = 10 } = {}) {
  const all = [];
  for (let page = 1; page <= maxPages; page++) {
    const items = await getList(client, "/holidays", { page, limit });
    all.push(...items);
    if (items.length < limit) break;
  }
  return all;
}

/** Submits attendance (`PRESENT`) together with the daily log (`POST /attendances/with-daily-log`). */
export function submitAttendanceWithDailyLog(
  client,
  { date, activity_log, lesson_learned, obstacles, latitude, longitude }
) {
  const body = { date, status: "PRESENT", activity_log, lesson_learned, obstacles };
  if (typeof latitude === "number" && typeof longitude === "number") {
    body.latitude = latitude;
    body.longitude = longitude;
  }
  return client.request("/attendances/with-daily-log", { method: "POST", body });
}

/** Submits an excused absence (`POST /attendances` with `status: "ON_LEAVE"`). */
export function submitLeave(client, { participantId, date, leaveReason }) {
  return client.request("/attendances", {
    method: "POST",
    body: { status: "ON_LEAVE", leave_reason: leaveReason, date, participant_id: participantId },
  });
}

/** Updates a `DRAFT` or `NEEDS_REVISION` daily log (`PUT /daily-logs/{id}`). */
export function updateDailyLog(client, logId, payload) {
  return client.request(`/daily-logs/${logId}`, { method: "PUT", body: payload });
}
