/**
 * Studio authentication with zero dependencies: a scrypt password hash in ADMIN_PASSWORD_HASH and an
 * HMAC-signed, HttpOnly, SameSite=Strict session cookie signed with ADMIN_SESSION_SECRET.
 *
 * Hash a password with:  npm run admin:password -- "your long password"
 */
import { randomBytes, randomUUID, scryptSync, timingSafeEqual, createHmac } from "node:crypto";

export const COOKIE_NAME = "jsj_admin";
export const SESSION_TTL_SECONDS = 8 * 60 * 60;

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32, maxmem: 64 * 1024 * 1024 };

/** `scrypt$N$r$p$salt$hash` (base64url). */
export function hashPassword(password, salt = randomBytes(16)) {
  const key = scryptSync(String(password), salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: SCRYPT.maxmem });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

export function verifyPassword(password, stored) {
  const m = /^scrypt\$(\d+)\$(\d+)\$(\d+)\$([A-Za-z0-9_-]+)\$([A-Za-z0-9_-]+)$/.exec(String(stored || ""));
  if (!m) return false;
  const N = Number(m[1]), r = Number(m[2]), p = Number(m[3]);
  if (N < 16384 || N > 1 << 20 || r < 8 || r > 32 || p < 1 || p > 8) return false;
  try {
    const salt = Buffer.from(m[4], "base64url");
    const want = Buffer.from(m[5], "base64url");
    if (salt.length < 8 || want.length < 16) return false;
    const got = scryptSync(String(password), salt, want.length, { N, r, p, maxmem: 128 * 1024 * 1024 });
    return got.length === want.length && timingSafeEqual(got, want);
  } catch {
    return false;
  }
}

export function adminConfigured(env) {
  return Boolean(env && env.ADMIN_PASSWORD_HASH && env.ADMIN_SESSION_SECRET);
}

export function signSession(env, now = Date.now()) {
  if (!env.ADMIN_SESSION_SECRET) throw new Error("admin_not_configured");
  const payload = Buffer.from(JSON.stringify({ exp: Math.floor(now / 1000) + SESSION_TTL_SECONDS, n: randomUUID() })).toString("base64url");
  const sig = createHmac("sha256", env.ADMIN_SESSION_SECRET).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifySession(env, token, now = Date.now()) {
  if (!env || !env.ADMIN_SESSION_SECRET || !token) return false;
  const parts = String(token).split(".");
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const want = createHmac("sha256", env.ADMIN_SESSION_SECRET).update(payload).digest();
  let got;
  try {
    got = Buffer.from(sig, "base64url");
  } catch {
    return false;
  }
  if (got.length !== want.length || !timingSafeEqual(got, want)) return false;
  try {
    const body = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return Number.isFinite(body.exp) && body.exp > Math.floor(now / 1000);
  } catch {
    return false;
  }
}

export function readCookie(req, name = COOKIE_NAME) {
  const header = req.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return "";
}

export function isSecureRequest(req) {
  const proto = req.headers.get("x-forwarded-proto");
  if (proto) return proto.split(",")[0].trim() === "https";
  try {
    return new URL(req.url).protocol === "https:";
  } catch {
    return false;
  }
}

export function sessionCookie(token, secure) {
  return `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_TTL_SECONDS}${secure ? "; Secure" : ""}`;
}

export function clearCookie(secure) {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? "; Secure" : ""}`;
}

/** In-memory login throttle: at most `max` failures per IP per window. Good enough for one admin. */
export class RateLimiter {
  constructor({ max = 6, windowMs = 10 * 60 * 1000 } = {}) {
    this.max = max;
    this.windowMs = windowMs;
    this.hits = new Map();
  }
  allow(key, now = Date.now()) {
    const e = this.hits.get(key);
    return !e || now >= e.reset || e.count < this.max;
  }
  fail(key, now = Date.now()) {
    const e = this.hits.get(key);
    if (!e || now >= e.reset) this.hits.set(key, { count: 1, reset: now + this.windowMs });
    else e.count += 1;
    if (this.hits.size > 5000) {
      for (const [k, v] of this.hits) if (now >= v.reset) this.hits.delete(k);
    }
  }
  reset(key) {
    this.hits.delete(key);
  }
  retryAfter(key, now = Date.now()) {
    const e = this.hits.get(key);
    if (!e || now >= e.reset) return 0;
    return Math.max(1, Math.ceil((e.reset - now) / 1000));
  }
}
