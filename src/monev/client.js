/**
 * @module monev/client
 * HTTP client for MagangHub Monev API with JWT access token management,
 * rotating `monev_refresh_token` handling inside a distributed lock,
 * and automatic 1x retry on HTTP 401 / `X-Authentication-Required: true`.
 */

import { getConfig } from "../config.js";

/** Generic error thrown by MagangHub Monev API calls. */
export class MonevApiError extends Error {
  constructor(message, { status = 0, errorCode = null, requestId = null, body = null } = {}) {
    super(message);
    this.name = "MonevApiError";
    this.status = status;
    this.errorCode = errorCode;
    this.requestId = requestId;
    this.body = body;
  }
}

/** Error thrown when the refresh token is invalid or the 30-day SSO session has expired. */
export class MonevAuthExpiredError extends MonevApiError {
  constructor(
    message = "Sesi Monev berakhir atau refresh token tidak valid. Login ulang di browser lalu kirim /settoken <token>.",
    meta = {}
  ) {
    super(message, meta);
    this.name = "MonevAuthExpiredError";
  }
}

/** Extracts a cookie value from an array of `Set-Cookie` headers. */
export function extractCookieValue(setCookieHeaders, cookieName) {
  if (!Array.isArray(setCookieHeaders)) return null;
  const prefix = `${cookieName}=`;
  const match = setCookieHeaders.find((header) => header.startsWith(prefix));
  if (!match) return null;
  return match.split(";")[0].slice(prefix.length).trim();
}

async function parseResponsePayload(res) {
  const requestId = res.headers.get("x-request-id") || res.headers.get("x-trace-id");
  const authRequired = res.headers.get("x-authentication-required") === "true";
  const setCookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { res, json, text, requestId, authRequired, setCookies };
}

/** Creates a Monev API client instance. */
export function createMonevClient({ store, config = getConfig(), fetchImpl = fetch } = {}) {
  if (!store) {
    throw new Error("createMonevClient memerlukan instance store.");
  }

  const { apiBase, origin, bootstrapRefreshToken } = config.monev;

  async function resolveInitialRefreshToken() {
    const existing = await store.getRefreshToken();
    if (existing) return existing;
    if (bootstrapRefreshToken) {
      await store.setRefreshToken(bootstrapRefreshToken);
      return bootstrapRefreshToken;
    }
    throw new MonevAuthExpiredError(
      "Refresh token Monev belum tersedia di Redis maupun MONEV_REFRESH_TOKEN. Kirim /settoken <cookie> terlebih dahulu."
    );
  }

  async function refreshAccessToken({ ignoreCachedAccess = false } = {}) {
    return store.withRefreshLock(async () => {
      if (!ignoreCachedAccess) {
        const cached = await store.getAccessToken();
        if (cached) return cached;
      }

      const refreshToken = await resolveInitialRefreshToken();
      const rawRes = await fetchImpl(`${apiBase}/auth/refresh`, {
        method: "POST",
        headers: {
          Origin: origin,
          Accept: "application/json",
          Cookie: `monev_refresh_token=${refreshToken}`,
        },
        signal: AbortSignal.timeout(15000),
      });

      const { res, json, requestId, setCookies } = await parseResponsePayload(rawRes);
      const rotatedToken = extractCookieValue(setCookies, "monev_refresh_token");

      if (res.status === 401 || rotatedToken === "") {
        await store.clearAccessToken();
        throw new MonevAuthExpiredError(
          json?.message ||
            "Sesi Monev telah berakhir. Login ulang di browser (Incognito), salin cookie monev_refresh_token, lalu kirim /settoken <token>.",
          { status: res.status, errorCode: json?.error_code || "AUTHORIZATION_ERROR", requestId, body: json }
        );
      }

      if (res.status === 503) {
        throw new MonevApiError(
          "Layanan akun SIAPKerja sedang tidak tersedia (503). Coba lagi beberapa saat.",
          { status: 503, requestId, body: json }
        );
      }

      if (!res.ok) {
        throw new MonevApiError(
          json?.message || `Gagal refresh token Monev (HTTP ${res.status}).`,
          { status: res.status, errorCode: json?.error_code || null, requestId, body: json }
        );
      }

      if (rotatedToken && rotatedToken !== refreshToken) {
        await store.setRefreshToken(rotatedToken);
      }

      const accessToken = json?.access_token ?? json?.data?.access_token;
      if (!accessToken) {
        throw new MonevApiError("Response /auth/refresh tidak berisi access_token.", {
          status: res.status,
          requestId,
          body: json,
        });
      }

      await store.setAccessToken(accessToken);
      return accessToken;
    });
  }

  async function getAccessToken() {
    return (await store.getAccessToken()) || refreshAccessToken({ ignoreCachedAccess: false });
  }

  async function request(path, { method = "GET", query = null, body = null, timeoutMs = 20000 } = {}) {
    const url = new URL(`${apiBase}${path.startsWith("/") ? path : `/${path}`}`);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null && v !== "") {
          url.searchParams.set(k, String(v));
        }
      }
    }

    const executeOnce = async (token) => {
      const hasBody = body !== null && body !== undefined;
      const res = await fetchImpl(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Origin: origin,
          Accept: "application/json",
          ...(hasBody ? { "Content-Type": "application/json" } : {}),
        },
        body: hasBody ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
      return parseResponsePayload(res);
    };

    let token = await getAccessToken();
    let attempt = await executeOnce(token);

    if (attempt.res.status === 401 || attempt.authRequired) {
      await store.clearAccessToken();
      token = await refreshAccessToken({ ignoreCachedAccess: true });
      attempt = await executeOnce(token);
    }

    if (!attempt.res.ok) {
      const message =
        attempt.json?.message ||
        attempt.json?.error ||
        `Request Monev ${method} ${path} gagal (HTTP ${attempt.res.status}).`;
      throw new MonevApiError(message, {
        status: attempt.res.status,
        errorCode: attempt.json?.error_code || null,
        requestId: attempt.requestId,
        body: attempt.json || attempt.text.slice(0, 300),
      });
    }

    return attempt.json;
  }

  return {
    getAccessToken,
    refreshAccessToken,
    request,
    async updateRefreshToken(newToken) {
      await store.setRefreshToken(newToken.trim());
      await store.clearAccessToken();
      return refreshAccessToken({ ignoreCachedAccess: true });
    },
  };
}
