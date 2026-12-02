/**
 * The one path an order takes from `created` to `paid`.
 *
 * Two callers have to agree exactly: POST /api/capture, where the buyer is on the page and PayPal
 * answered the capture, and POST /api/paypal-webhook, where the money arrives later — typically for a
 * capture PayPal first answered with PENDING. Both mark the order, move stock only for the write that
 * won the transition, and announce `order.paid` under the same `order-paid-<id>` key, so an order that
 * is paid once is counted and announced once whichever route saw it first.
 */

import { WEBHOOK_EVENTS, sendWebhook } from "./webhooks.mjs";

/**
 * The paid mark and the stock move are one statement, so they commit together or not at all. As two
 * statements, a failed stock write left the order paid and the shelf untouched, and every later retry
 * saw `paid` and skipped stock for good. A single rolled-back statement leaves the order `created`,
 * which is exactly the state a retry can repair.
 *
 * `returning id` is the point: an empty result means this request lost the transition to another one
 * (a retried capture, a webhook redelivery), so it must not move stock. The stock update reads `won`,
 * so it moves only for the write that made the transition.
 *
 * `refunded` is excluded with `paid`, not merely skipped: a `COMPLETED` that arrives after the refund —
 * PayPal redelivering an event from before it, or the two crossing in flight — must leave the sale
 * refunded. A statement that only skipped `paid` would quietly put returned money back on the books.
 */
export const MARK_PAID = `
with won as (
  update orders set status = 'paid', capture_status = $2, paid_at = now()
   where id = $1 and status not in ('paid', 'refunded')
  returning id
), moved as (
  update products p set stock = greatest(0, p.stock - i.qty)
    from order_items i, won
   where i.order_id = won.id and p.sku = i.sku and p.stock is not null
  returning p.sku
)
select id from won`;

/**
 * Queue the paid event for an order. Safe to call again for the same order: the key is derived from
 * the order's own id, so a repeat collapses into the delivery already in the outbox.
 *
 * @param {{id:unknown, total_cents:unknown}} order
 * @param {string} status the PayPal capture status
 * @param {Record<string,string|undefined>} [env]
 * @param {{db?:{query:(text:string,params?:unknown[])=>Promise<Record<string,unknown>[]>}, outbound?:Function}} [deps]
 */
export async function announcePaid(order, status, env = process.env, deps = {}) {
  const send = typeof deps.outbound === "function" ? deps.outbound : sendWebhook;
  await send(
    WEBHOOK_EVENTS.orderPaid,
    { reference: String(order.id), totalCents: Number(order.total_cents), status },
    env,
    { ...deps, idempotencyKey: `order-paid-${order.id}` },
  );
}

/**
 * Mark an order paid and move stock for the winner only (one statement, see MARK_PAID), then announce it.
 *
 * @param {{query:(text:string,params?:unknown[])=>Promise<Record<string,unknown>[]>}} db
 * @param {{id:unknown, total_cents:unknown}} order
 * @param {string} status the PayPal capture status
 * @param {Record<string,string|undefined>} [env]
 * @param {{db?:{query:(text:string,params?:unknown[])=>Promise<Record<string,unknown>[]>}, outbound?:Function}} [deps]
 * @returns {Promise<{won:boolean}>} `won` is true only for the request that moved the row
 */
export async function settlePaid(db, order, status, env = process.env, deps = {}) {
  const marked = await db.query(MARK_PAID, [order.id, status]);
  const won = Array.isArray(marked) ? marked.length > 0 : true;
  // A refunded order is not a sale, so it is not announced as one. The statement above refuses the
  // flip too; this keeps `order.paid` quiet even though `announcePaid` is otherwise safe to repeat.
  if (String(order.status) !== "refunded") await announcePaid(order, status, env, { ...deps, db });
  return { won };
}

/**
 * The way back: money PayPal reports as refunded or reversed stops counting as a sale.
 *
 * One statement, like MARK_PAID, guarded on `status = 'paid'`, so only the first delivery flips the
 * row and a repeated delivery cannot toggle it twice. Stock is deliberately not moved
 * back: a refund does not prove the piece is on the shelf again.
 */
export const MARK_REFUNDED = `
update orders set status = 'refunded'
 where id = $1 and status = 'paid'
returning id`;

/**
 * Flip a paid order to `refunded` after PayPal reports the capture refunded or reversed.
 *
 * @param {{query:(text:string,params?:unknown[])=>Promise<Record<string,unknown>[]>}} db
 * @param {{id:unknown}} order
 * @returns {Promise<{won:boolean}>} `won` is true only for the delivery that changed the row
 */
export async function settleRefunded(db, order) {
  const marked = await db.query(MARK_REFUNDED, [order.id]);
  return { won: Array.isArray(marked) ? marked.length > 0 : true };
}

/**
 * Record what PayPal said about a capture that has not paid (PENDING, DENIED, ...). Best-effort: a
 * failed write must not change the answer the buyer or PayPal gets.
 *
 * @param {{query:(text:string,params?:unknown[])=>Promise<Record<string,unknown>[]>}} db
 * @param {unknown} orderId
 * @param {string} status
 */
export async function markCaptureStatus(db, orderId, status) {
  await db
    .query(`update orders set capture_status = $2 where id = $1 and status = 'created'`, [orderId, status])
    .catch(() => {});
}

/**
 * Money arrived for an amount that is not the total we recorded: leave the order for a human instead
 * of marking it paid. A refunded order is left alone for the same reason as in MARK_PAID — its money
 * is already accounted for, and a late event must not reopen it.
 *
 * @param {{query:(text:string,params?:unknown[])=>Promise<Record<string,unknown>[]>}} db
 * @param {unknown} orderId
 */
export async function markAmountMismatch(db, orderId) {
  await db
    .query(`update orders set status = 'amount_mismatch' where id = $1 and status not in ('paid', 'refunded')`, [orderId])
    .catch(() => {});
}
