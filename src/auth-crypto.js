import crypto from "crypto";
import { promisify } from "util";

const scrypt = promisify(crypto.scrypt);

export const LOGIN_RE = /^[A-Za-z0-9_]{3,24}$/;
export const SCRYPT_OPTS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const HASH_LEN = 64;
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const TELEGRAM_MAX_AGE_SEC = 24 * 60 * 60;

export function normalizeLogin(login) {
  if (typeof login !== "string") return null;
  const trimmed = login.trim();
  if (!LOGIN_RE.test(trimmed)) return null;
  return { login: trimmed, key: trimmed.toLowerCase() };
}

export function passwordOk(password) {
  return typeof password === "string" && password.length >= 8 && password.length <= 200;
}

export async function hashPassword(password, saltHex) {
  const salt = saltHex || crypto.randomBytes(16).toString("hex");
  const buf = await scrypt(password, salt, HASH_LEN, SCRYPT_OPTS);
  return { salt, hash: buf.toString("hex") };
}

export async function verifyPassword(password, salt, hashHex) {
  if (!password || !salt || !hashHex) return false;
  try {
    const got = await scrypt(password, salt, HASH_LEN, SCRYPT_OPTS);
    const want = Buffer.from(String(hashHex), "hex");
    if (got.length !== want.length) return false;
    return crypto.timingSafeEqual(got, want);
  } catch {
    return false;
  }
}

export function verifyTelegramAuth(data, botToken, { maxAgeSec = TELEGRAM_MAX_AGE_SEC, nowSec } = {}) {
  if (!data || typeof data !== "object" || !botToken) return { ok: false, error: "invalid" };
  const hash = String(data.hash || "");
  if (!/^[a-f0-9]{64}$/i.test(hash)) return { ok: false, error: "invalid" };
  const authDate = Number(data.auth_date);
  if (!Number.isFinite(authDate) || authDate <= 0) return { ok: false, error: "invalid" };
  const now = Number.isFinite(nowSec) ? nowSec : Math.floor(Date.now() / 1000);
  if (Math.abs(now - authDate) > maxAgeSec) return { ok: false, error: "expired" };
  const parts = Object.keys(data)
    .filter((k) => k !== "hash" && data[k] !== undefined && data[k] !== null)
    .sort()
    .map((k) => `${k}=${data[k]}`);
  const check = parts.join("\n");
  const secret = crypto.createHash("sha256").update(botToken).digest();
  const hmac = crypto.createHmac("sha256", secret).update(check).digest("hex");
  const a = Buffer.from(hmac, "hex");
  const b = Buffer.from(hash.toLowerCase(), "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, error: "invalid" };
  return {
    ok: true,
    id: String(data.id),
    username: data.username ? String(data.username) : "",
    firstName: data.first_name ? String(data.first_name) : "",
  };
}

export function pkcePair() {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export function newState() {
  return crypto.randomBytes(24).toString("base64url");
}

export function newToken() {
  return crypto.randomBytes(32).toString("base64url");
}

export function hashToken(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}

export function tokenMatches(presented, storedHash) {
  if (!presented || !storedHash) return false;
  const got = Buffer.from(hashToken(presented));
  const want = Buffer.from(String(storedHash));
  if (got.length !== want.length) return false;
  return crypto.timingSafeEqual(got, want);
}

export function socialLoginHint(provider, rawName) {
  const prefix = { google: "g_", discord: "d_", vk: "vk_", telegram: "tg_" }[provider] || "u_";
  const cleaned = String(rawName || "").replace(/[^A-Za-z0-9_]/g, "").slice(0, 24 - prefix.length);
  const suffix = cleaned || crypto.randomBytes(5).toString("hex").slice(0, 8);
  return (prefix + suffix).slice(0, 24);
}
