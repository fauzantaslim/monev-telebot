// Test POST /auth/refresh outside the browser. Never prints raw tokens.
// Run: node scripts/test-refresh.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { getConfig } from "../src/config.js";
import { extractCookieValue } from "../src/monev/client.js";

const ENV_PATH = new URL("../.env", import.meta.url);

function saveEnvVar(key, value) {
  const lines = readFileSync(ENV_PATH, "utf8").split(/\r?\n/);
  const updated = lines.map((l) => (l.startsWith(`${key}=`) ? `${key}=${value}` : l));
  writeFileSync(ENV_PATH, updated.join("\n"));
}

function jwtInfo(token) {
  try {
    const p = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
    return { ttl: p.ttl, exp: p.exp, iat: p.iat, claims: Object.keys(p) };
  } catch {
    return null;
  }
}

const mask = (t) => (t ? `${t.slice(0, 6)}...${t.slice(-6)} (len ${t.length})` : "-");

const config = getConfig();
const token = config.monev.bootstrapRefreshToken;
if (!token) throw new Error("MONEV_REFRESH_TOKEN kosong di .env");

const res = await fetch(`${config.monev.apiBase}/auth/refresh`, {
  method: "POST",
  headers: {
    Origin: config.monev.origin,
    Accept: "application/json",
    Cookie: `monev_refresh_token=${token}`,
  },
});

console.log("status:", res.status);
console.log("cf-mitigated / server:", res.headers.get("cf-mitigated"), "/", res.headers.get("server"));
console.log("x-request-id:", res.headers.get("x-request-id"));

const text = await res.text();
let body = null;
try {
  body = JSON.parse(text);
} catch {
  body = null;
}

if (!res.ok || !body) {
  console.log("body (non-sukses):", text.slice(0, 300));
  process.exit(1);
}

console.log("body keys:", Object.keys(body));
const access = body.access_token ?? body.data?.access_token;
if (access) {
  const info = jwtInfo(access);
  console.log("access_token:", mask(access));
  console.log("access claims:", info?.claims, "ttl(s):", info?.ttl, "exp:", info?.exp);
}

const setCookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
console.log("Set-Cookie names:", setCookies.map((c) => c.split("=")[0]));

const rotated = extractCookieValue(setCookies, "monev_refresh_token");
if (rotated === null) {
  console.log("Tidak ada Set-Cookie monev_refresh_token (tidak berotasi)");
} else if (rotated === "") {
  console.log("Server MENGHAPUS refresh token (Max-Age=0)");
} else if (rotated !== token) {
  console.log("REFRESH TOKEN BERROTASI -> .env diperbarui dengan token baru:", mask(rotated));
  saveEnvVar("MONEV_REFRESH_TOKEN", rotated);
} else {
  console.log("Refresh token sama (tidak berotasi)");
}
