/** Shared guard for Studio API routes: configured, same-origin, custom header, session cookie, store. */
import { json, sameOrigin } from "../../http.mjs";
import { adminConfigured, readCookie, verifySession } from "../../admin/auth.mjs";
import { createStore } from "../../admin/store.mjs";

export function clientIp(req) {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim() || "unknown";
  return req.headers.get("x-real-ip") || "local";
}

/** CSRF guard for state-changing endpoints: same-origin + a custom header a cross-site form cannot set. */
export function sameOriginAndHeader(req, env) {
  if (!sameOrigin(req, env)) return json({ error: "forbidden" }, 403);
  if (req.headers.get("x-jsj-admin") !== "1") return json({ error: "forbidden" }, 403);
  return null;
}

/** @returns {{error:Response}|{store:ReturnType<typeof createStore>}} */
export function adminGuard(req, env) {
  if (!adminConfigured(env)) return { error: json({ error: "admin_not_configured" }, 503) };
  const bad = sameOriginAndHeader(req, env);
  if (bad) return { error: bad };
  if (!verifySession(env, readCookie(req))) return { error: json({ error: "unauthorized" }, 401) };
  const store = createStore(env);
  if (!store) return { error: json({ error: "admin_storage_not_configured" }, 503) };
  return { store };
}
