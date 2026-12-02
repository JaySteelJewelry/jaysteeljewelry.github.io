/**
 * The scheduled retry pump: `GET`/`POST /api/webhook-retry`.
 *
 * A pending delivery is normally retried by the next event's send, but a shop can be quiet for days,
 * and a failed `order.paid` must not wait for the next signup. The host's scheduler calls this route
 * on a timer; it answers 503 while `CRON_SECRET` is unset, and 401 without that exact bearer token,
 * so nobody else can make the shop call out.
 *
 * Vercel Cron sends `Authorization: Bearer $CRON_SECRET` on its own once the variable is set. On
 * Netlify the scheduled function in `netlify/functions/webhook-retry.mjs` runs the pump in-process
 * instead of calling this route, because a scheduled function has no request to authenticate.
 */
import { timingSafeEqual } from "node:crypto";
import { json, methodNotAllowed } from "../http.mjs";
import { retryDueWebhooks } from "../webhooks.mjs";

/** Compare without leaking where the two differ, and without `timingSafeEqual`'s length throw. */
function sameSecret(given, expected) {
  const a = Buffer.from(String(given), "utf8");
  const b = Buffer.from(String(expected), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * @param {Request} req
 * @param {Record<string,string|undefined>} [env]
 * @param {{db?:{query:(text:string,params?:unknown[])=>Promise<Record<string,unknown>[]>}, fetch?:typeof fetch}} [deps]
 */
export async function handleWebhookRetry(req, env = process.env, deps = {}) {
  if (req.method !== "POST" && req.method !== "GET") return methodNotAllowed(req.method, ["POST", "GET"]);

  const secret = String(env.CRON_SECRET || "").trim();
  if (!secret) return json({ error: "retry_not_configured" }, 503);
  const header = req.headers.get("authorization") || "";
  // The scheme is required, so a token pasted into the wrong header is refused rather than guessed at.
  const given = /^Bearer\s+/i.test(header) ? header.replace(/^Bearer\s+/i, "").trim() : "";
  if (!sameSecret(given, secret)) return json({ error: "unauthorized" }, 401);

  const result = await retryDueWebhooks(env, deps);
  if (result.ok) return json(result);
  // Webhooks switched off is a state, not a failure: the scheduler is told there was nothing to do.
  return json(result, result.reason === "webhooks_not_configured" ? 200 : 503);
}

export default handleWebhookRetry;
