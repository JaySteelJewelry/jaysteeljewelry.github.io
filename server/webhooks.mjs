/**
 * Outbound webhooks: our own outbox in Postgres, signed to the Standard Webhooks spec.
 *
 * The site's key events — a new subscriber, an order created, an order paid — are written to
 * `webhook_deliveries` (db/schema.sql) and POSTed to `WEBHOOK_URL`. Postgres is the queue, so an
 * event survives an endpoint that is down: each row keeps its attempt count, the time of the next
 * try, and what the endpoint answered. A later event retries whatever is due, and the scheduled
 * pump (`retryDueWebhooks`, behind `/api/webhook-retry`) retries it on a timer, so a quiet shop
 * recovers too. After MAX_ATTEMPTS the row is marked `failed` and given up on, and the pump keeps the
 * log bounded: delivered and failed rows older than RETENTION_DAYS go, and only the newest
 * RETENTION_ROWS finished rows stay — whether or not a WEBHOOK_URL is set, since the trim is about the
 * table, not the endpoint. So the log stays a log and not a leak, and a busy shop cannot outgrow it.
 *
 * An event is identified by its own key — a signup's address hash, an order's reference — and that
 * key is the table's primary key, so a retried request, or a PayPal event delivered twice, cannot
 * deliver the same news twice. The row stays after delivery as the delivery log.
 *
 * Every delivery is signed to the **Standard Webhooks** spec — `webhook-id`, `webhook-timestamp`,
 * and `webhook-signature: v1,<base64 HMAC-SHA256 of "id.timestamp.body">` — so a receiver verifies
 * it the same way it verifies any provider that follows the spec. The body is `{ type, data }`:
 * one endpoint receives all three events, so the type travels with the payload.
 *
 * Sending is always best-effort: a webhook that cannot be queued or delivered never fails the
 * visitor's request, because the subscriber is already stored and the money is already captured.
 * The failure is logged for the function's logs instead.
 *
 * This replaced Svix (package `svix`), which owned the same four jobs — signing, retries, the
 * delivery log, idempotency — behind an account and a monthly fee. The signatures stay spec
 * compatible, so a consumer that already verifies Standard Webhooks needs no new library.
 */
import { createHash, createHmac } from "node:crypto";
import { neonClient } from "./db.mjs";

export const WEBHOOK_EVENTS = Object.freeze({
  subscriberCreated: "subscriber.created",
  orderCreated: "order.created",
  orderPaid: "order.paid",
});

/** Attempts before a delivery is given up on, and the wait before each retry (seconds). */
export const MAX_ATTEMPTS = 5;
const BACKOFF_SECONDS = [30, 120, 600, 3600, 21600];
/** How long a finished delivery stays as the log before the pump deletes it. */
export const RETENTION_DAYS = 30;
/** How many finished rows the log keeps, newest first — the age window is not a bound on a busy shop. */
export const RETENTION_ROWS = 1000;
/** A slow endpoint must not hold a buyer's request open. */
const DELIVERY_TIMEOUT_MS = 5000;
/** Due deliveries retried by one send, so the drain costs a bounded amount of time. */
const DRAIN_LIMIT = 3;
/** Batches one scheduled run may spend, so the route finishes inside a function's timeout. */
const RETRY_BATCHES = 2;

/** Claim one event. `do nothing` is the idempotency: the key has been announced already. */
export const OUTBOX_QUEUE = `
insert into webhook_deliveries (event_id, event_type, payload)
values ($1, $2, $3::jsonb)
on conflict (event_id) do nothing
returning event_id`;

/** What a key that would not insert is already up to. */
export const OUTBOX_READ = `
select status, attempts, next_attempt_at from webhook_deliveries where event_id = $1`;

/** Take the next attempt. An empty result means another request owns it, or it is no longer pending. */
export const OUTBOX_CLAIM = `
update webhook_deliveries
   set attempts = attempts + 1
 where event_id = $1 and status = 'pending'
returning attempts`;

export const OUTBOX_DELIVERED = `
update webhook_deliveries
   set status = 'delivered', delivered_at = now(), last_status = $2, last_error = null
 where event_id = $1`;

export const OUTBOX_FAILED = `
update webhook_deliveries
   set last_status = $2,
       last_error = $3,
       status = case when $4::boolean then 'failed' else 'pending' end,
       next_attempt_at = now() + make_interval(secs => $5::double precision)
 where event_id = $1`;

export const OUTBOX_DUE = `
select event_id, event_type, payload
  from webhook_deliveries
 where status = 'pending' and next_attempt_at <= now()
 order by next_attempt_at
 limit $1`;

/**
 * Keep the log bounded by age: finished rows older than the retention window are deleted. Pending rows
 * are the queue and are never touched. A failed row is dated by its last attempt — `next_attempt_at`
 * is that attempt plus its backoff — so it is kept at least as long as a delivered one.
 */
export const OUTBOX_PRUNE = `
delete from webhook_deliveries
 where status <> 'pending'
   and coalesce(delivered_at, next_attempt_at) < now() - ($1::int * interval '1 day')
returning event_id`;

/**
 * Cap the log by count as well: everything but the newest RETENTION_ROWS finished rows goes, since
 * thirty days is no bound on a shop sending thousands of events. A failed row is dated by its last
 * attempt plus its backoff (up to six hours), so a failure outranks deliveries made around it. Pending
 * rows are the queue: neither statement touches them, and the cap does not count them.
 */
export const OUTBOX_CAP = `
delete from webhook_deliveries
 where status <> 'pending'
   and event_id in (
     select event_id
       from webhook_deliveries
      where status <> 'pending'
      order by coalesce(delivered_at, next_attempt_at) desc, event_id desc
     offset $1::int
   )
returning event_id`;

/**
 * @param {Record<string,string|undefined>} [env]
 * @returns {{url:string, secret:string}}
 */
export function webhookConfig(env = process.env) {
  const read = (name) => String(env[name] == null ? "" : env[name]).trim();
  return { url: read("WEBHOOK_URL"), secret: read("WEBHOOK_SECRET") };
}

/**
 * https only, so order details never travel in the clear. Loopback http is allowed for a local
 * receiver; nothing else is.
 * @param {string} url
 * @returns {URL|null}
 */
function endpointOf(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol === "https:") return parsed;
  const loopback = ["localhost", "127.0.0.1", "[::1]", "::1"];
  if (parsed.protocol === "http:" && loopback.includes(parsed.hostname)) return parsed;
  return null;
}

/** @param {Record<string,string|undefined>} [env] */
export function isWebhookConfigured(env = process.env) {
  const { url, secret } = webhookConfig(env);
  return Boolean(endpointOf(url) && secret);
}

/**
 * The HMAC key. The secret is base64 with an optional `whsec_` prefix, which is how the Standard
 * Webhooks spec, `openssl rand -base64 24` and every receiver's verifier present it. A secret that
 * does not decode to enough bytes is signed as typed, so a hand-written one still works.
 * @param {string} secret
 */
function signingKey(secret) {
  const raw = String(secret).replace(/^whsec_/, "");
  const decoded = Buffer.from(raw, "base64");
  return decoded.length >= 16 ? decoded : Buffer.from(String(secret), "utf8");
}

/**
 * The `webhook-signature` header value for one delivery.
 * @param {string} secret
 * @param {string} id
 * @param {string} timestamp seconds since the epoch, as sent
 * @param {string} body the exact bytes that are POSTed
 */
export function signWebhook(secret, id, timestamp, body) {
  const hmac = createHmac("sha256", signingKey(secret)).update(`${id}.${timestamp}.${body}`);
  return `v1,${hmac.digest("base64")}`;
}

/** A stable, non-reversible id for an event that has no database id (a signup). */
export function eventId(...parts) {
  return createHash("sha256").update(parts.join("\u0000")).digest("hex").slice(0, 32);
}

/**
 * One POST, with the outbox bookkeeping around it. Never throws: the caller's request has already
 * succeeded, and a delivery that cannot be made is a retry, not an error for the visitor.
 *
 * @param {{query:(text:string,params?:unknown[])=>Promise<Record<string,unknown>[]>}} db
 * @param {{url:string, secret:string, endpoint:URL}} config
 * @param {string} id
 * @param {string} eventType
 * @param {Record<string, unknown>} payload
 * @param {typeof fetch} fetchImpl
 * @returns {Promise<boolean>} true when the endpoint answered 2xx
 */
async function attemptDelivery(db, config, id, eventType, payload, fetchImpl) {
  const claimed = await db.query(OUTBOX_CLAIM, [id]);
  if (Array.isArray(claimed) && claimed.length === 0) return false;
  const attempts = Number(claimed && claimed[0] && claimed[0].attempts) || 1;

  const body = JSON.stringify({ type: eventType, data: payload });
  const timestamp = String(Math.floor(Date.now() / 1000));

  let status = 0;
  let detail = "";
  try {
    const res = await fetchImpl(config.endpoint.href, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": "jaysteeljewelry-webhooks/1 (+https://jaysteeljewelry.github.io/)",
        "webhook-id": id,
        "webhook-timestamp": timestamp,
        "webhook-signature": signWebhook(config.secret, id, timestamp, body),
        "webhook-event-type": eventType,
      },
      body,
      signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
    });
    status = Number(res.status) || 0;
    if (!res.ok) detail = await res.text().catch(() => "");
  } catch (err) {
    detail = err instanceof Error ? err.message : String(err);
  }

  if (status >= 200 && status < 300) {
    await db.query(OUTBOX_DELIVERED, [id, status]);
    return true;
  }

  const delay = BACKOFF_SECONDS[Math.min(attempts - 1, BACKOFF_SECONDS.length - 1)];
  await db.query(OUTBOX_FAILED, [id, status || null, String(detail).slice(0, 300), attempts >= MAX_ATTEMPTS, delay]);
  console.warn(`webhook ${eventType} not delivered (attempt ${attempts}/${MAX_ATTEMPTS}): ${status || detail}`.slice(0, 300));
  return false;
}

/** One drain at a time per warm function: the retry path must not recurse into itself. */
let draining = false;

/**
 * Retry what is due, batch by batch. A failed attempt moves its own row's `next_attempt_at` forward,
 * so the next query cannot return the same row and the loop ends when nothing is due.
 * @param {{query:(text:string,params?:unknown[])=>Promise<Record<string,unknown>[]>}} db
 * @param {{url:string, secret:string, endpoint:URL}} config
 * @param {typeof fetch} fetchImpl
 * @param {number} batches
 * @returns {Promise<{retried:number, delivered:number}>}
 */
async function drain(db, config, fetchImpl, batches) {
  let retried = 0;
  let delivered = 0;
  for (let batch = 0; batch < batches; batch++) {
    const due = await db.query(OUTBOX_DUE, [DRAIN_LIMIT]);
    if (!Array.isArray(due) || due.length === 0) break;
    for (const row of due) {
      if (!row) continue;
      let payload = row.payload;
      if (typeof payload === "string") {
        try {
          payload = JSON.parse(payload);
        } catch {
          continue;
        }
      }
      retried += 1;
      if (await attemptDelivery(db, config, String(row.event_id), String(row.event_type), payload, fetchImpl)) {
        delivered += 1;
      }
    }
    if (due.length < DRAIN_LIMIT) break;
  }
  return { retried, delivered };
}

/**
 * The one batch a send rides along, so an endpoint that was down recovers on the next piece of news
 * without the send paying for the whole queue.
 */
async function drainDue(db, config, fetchImpl) {
  if (draining) return;
  draining = true;
  try {
    await drain(db, config, fetchImpl, 1);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    console.warn(`webhook retries skipped: ${detail.slice(0, 200)}`);
  } finally {
    draining = false;
  }
}

/** One line per kind of trim, so a log that lost rows says which rule took them. */
function logTrim(removed, why) {
  const count = Array.isArray(removed) ? removed.length : 0;
  if (count) console.log(`webhook log: trimmed ${count} row${count === 1 ? "" : "s"} ${why}`);
}

/**
 * Retire the log: the age window first, then the count cap. Best-effort on purpose: the deliveries in
 * this run already went out, so a trim that cannot run is a warning in the log, never a failed retry
 * run.
 * @param {{query:(text:string,params?:unknown[])=>Promise<Record<string,unknown>[]>}} db
 */
async function trim(db) {
  try {
    logTrim(await db.query(OUTBOX_PRUNE, [RETENTION_DAYS]), `older than ${RETENTION_DAYS} days`);
    logTrim(await db.query(OUTBOX_CAP, [RETENTION_ROWS]), `past the ${RETENTION_ROWS}-row cap`);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    console.warn(`webhook log trim skipped: ${detail.slice(0, 200)}`);
  }
}

/**
 * The outbox's connection, when there is one to be had. A `DATABASE_URL` that cannot be parsed is
 * reported and treated as no database: the pump answers a scheduler, it does not throw at one.
 * @param {Record<string,string|undefined>} env
 * @param {{db?:{query:(text:string,params?:unknown[])=>Promise<Record<string,unknown>[]>}}} [deps]
 */
function outboxOf(env, deps = {}) {
  if (deps.db) return deps.db;
  if (!env.DATABASE_URL) return null;
  try {
    return neonClient(env.DATABASE_URL);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    console.warn(`webhook outbox unavailable: ${detail.slice(0, 200)}`);
    return null;
  }
}

/**
 * The retry pump a scheduler calls. Relying on the next event to retry means a failed `order.paid`
 * can sit for days in a quiet shop, so this drains the due rows on a timer instead.
 *
 * The trim is not part of delivering: it belongs to the table, so it runs once, up front, on every
 * run that has a database. Switching delivery off therefore pauses sending without freezing the log.
 *
 * @param {Record<string,string|undefined>} [env]
 * @param {{db?:{query:(text:string,params?:unknown[])=>Promise<Record<string,unknown>[]>}, fetch?:typeof fetch}} [deps]
 * @returns {Promise<{ok:boolean, reason?:string, skipped?:string, retried?:number, delivered?:number}>}
 */
export async function retryDueWebhooks(env = process.env, deps = {}) {
  const config = webhookConfig(env);
  const endpoint = endpointOf(config.url);
  const db = outboxOf(env, deps);

  // Before the delivery decision, so neither a switched-off receiver nor a bad or busy run skips it.
  if (db) await trim(db);

  if (!config.url || !config.secret) return { ok: false, reason: "webhooks_not_configured" };
  if (!endpoint) return { ok: false, reason: "insecure_endpoint" };
  if (!db) return { ok: false, reason: "webhooks_not_configured" };
  // A send is already draining in this function: this run has nothing to add and must not wait.
  if (draining) return { ok: true, skipped: "in_progress", retried: 0, delivered: 0 };

  draining = true;
  try {
    const { retried, delivered } = await drain(db, { ...config, endpoint }, deps.fetch || fetch, RETRY_BATCHES);
    return { ok: true, retried, delivered };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    console.warn(`webhook retries failed: ${detail.slice(0, 200)}`);
    return { ok: false, reason: "outbox_failed" };
  } finally {
    draining = false;
  }
}

/**
 * Queue one event for delivery. Never throws: the caller's request has already succeeded.
 *
 * @param {string} eventType one of WEBHOOK_EVENTS — the receiver routes on it
 * @param {Record<string, unknown>} payload the `data` half of the JSON body
 * @param {Record<string,string|undefined>} [env]
 * @param {{db?:{query:(text:string,params?:unknown[])=>Promise<Record<string,unknown>[]>}, fetch?:typeof fetch, idempotencyKey?:string}} [deps]
 *   `db` and `fetch` replace the real ones (tests); `idempotencyKey` names the event
 * @returns {Promise<{sent:boolean, id?:string, reason?:string}>}
 */
export async function sendWebhook(eventType, payload, env = process.env, deps = {}) {
  const config = webhookConfig(env);
  if (!config.url || !config.secret) return { sent: false, reason: "webhooks_not_configured" };
  const endpoint = endpointOf(config.url);
  if (!endpoint) return { sent: false, reason: "insecure_endpoint" };
  const target = { ...config, endpoint };
  const db = deps.db || (env.DATABASE_URL ? neonClient(env.DATABASE_URL) : null);
  if (!db) return { sent: false, reason: "webhooks_not_configured" };
  const fetchImpl = deps.fetch || fetch;

  const id = deps.idempotencyKey || eventId(eventType, JSON.stringify(payload));

  try {
    const queued = await db.query(OUTBOX_QUEUE, [id, eventType, JSON.stringify(payload)]);
    if (Array.isArray(queued) && queued.length === 0) {
      // The key is already known. Delivered means there is nothing to do; a failed one has been
      // given up on; a pending one is retried only once its backoff has elapsed.
      const [row] = await db.query(OUTBOX_READ, [id]);
      if (!row) return { sent: false, id, reason: "already_queued" };
      if (String(row.status) === "delivered") return { sent: false, id, reason: "already_delivered" };
      if (String(row.status) === "failed") return { sent: false, id, reason: "gave_up" };
      const due = row.next_attempt_at == null || new Date(row.next_attempt_at).getTime() <= Date.now();
      if (!due) return { sent: false, id, reason: "retry_scheduled" };
    }

    const sent = await attemptDelivery(db, target, id, eventType, payload, fetchImpl);
    await drainDue(db, target, fetchImpl);
    return sent ? { sent: true, id } : { sent: false, id, reason: "delivery_failed" };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    console.warn(`webhook ${eventType} not queued: ${detail.slice(0, 200)}`);
    return { sent: false, id, reason: "outbox_failed" };
  }
}

export default sendWebhook;
