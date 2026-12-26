/**
 * /api/admin/session — Studio login state.
 *   GET    -> { configured, authenticated, mode, label }
 *   POST   -> { password } sets the HttpOnly session cookie (rate limited per IP)
 *   DELETE -> clears the cookie
 */
import { json, methodNotAllowed, readJson } from "../../http.mjs";
import {
  RateLimiter, adminConfigured, clearCookie, isSecureRequest, readCookie, sessionCookie, signSession, verifyPassword, verifySession,
} from "../../admin/auth.mjs";
import { createStore } from "../../admin/store.mjs";
import { clientIp, sameOriginAndHeader } from "./common.mjs";

const limiter = new RateLimiter();

/** @param {Request} req @param {Record<string,string|undefined>} [env] @param {{limiter?:RateLimiter, now?:()=>number}} [deps] */
export async function handleAdminSession(req, env = process.env, deps = {}) {
  const configured = adminConfigured(env);
  const store = configured ? createStore(env) : null;

  if (req.method === "GET") {
    return json({
      configured,
      authenticated: configured && verifySession(env, readCookie(req), deps.now ? deps.now() : Date.now()),
      mode: store ? store.mode : null,
      label: store ? store.label : null,
      storageReady: Boolean(store),
    });
  }

  if (req.method === "POST") {
    if (!configured) return json({ error: "admin_not_configured" }, 503);
    const bad = sameOriginAndHeader(req, env);
    if (bad) return bad;
    const rl = deps.limiter || limiter;
    const now = deps.now ? deps.now() : Date.now();
    const ip = clientIp(req);
    if (!rl.allow(ip, now)) {
      return json({ error: "too_many_attempts" }, 429, { "retry-after": String(rl.retryAfter(ip, now)) });
    }
    const { body, error } = await readJson(req);
    if (error) return error;
    const password = body && typeof body.password === "string" ? body.password : "";
    if (!password || password.length > 400 || !verifyPassword(password, env.ADMIN_PASSWORD_HASH)) {
      rl.fail(ip, now);
      return json({ error: "invalid_credentials" }, 401);
    }
    rl.reset(ip);
    const token = signSession(env, now);
    return json(
      { ok: true, authenticated: true, mode: store ? store.mode : null, label: store ? store.label : null },
      200,
      { "set-cookie": sessionCookie(token, isSecureRequest(req)) },
    );
  }

  if (req.method === "DELETE") {
    const bad = sameOriginAndHeader(req, env);
    if (bad) return bad;
    return json({ ok: true }, 200, { "set-cookie": clearCookie(isSecureRequest(req)) });
  }

  return methodNotAllowed(req.method, ["GET", "POST", "DELETE"]);
}

export default handleAdminSession;
