// node --test test/paypal-webhook.test.mjs — PayPal's inbound capture events, offline: a fake verifier,
// a fake outbound sender, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handlePayPalWebhook } from "../server/api/paypal-webhook.mjs";
import { paypalConfig, verifyPayPalWebhook } from "../server/paypal.mjs";

const ENV = {
  DATABASE_URL: "postgres://u:p@db.test/neondb",
  PAYPAL_CLIENT_ID: "client-id",
  PAYPAL_CLIENT_SECRET: "client-secret",
  PAYPAL_WEBHOOK_ID: "WH-TEST-1",
};

const ORDER_ID = "11111111-1111-4111-8111-111111111111";
const ORDER = { id: ORDER_ID, total_cents: 9000, status: "created", capture_status: "PENDING" };

/** A stand-in for the outbound sender: records what the handler asked to announce. */
function fakeOutbound() {
  const sent = [];
  const outbound = async (eventType, payload, env, deps) => {
    sent.push({ kind: "message", eventType, payload, options: deps });
    return { sent: true, id: deps && deps.idempotencyKey };
  };
  outbound.sent = sent;
  return outbound;
}

function captureEvent(overrides = {}) {
  return {
    id: "WH-EVENT-1",
    event_type: "PAYMENT.CAPTURE.COMPLETED",
    resource: {
      id: "CAPTURE-1",
      status: "COMPLETED",
      amount: { value: "90.00", currency_code: "USD" },
      custom_id: ORDER_ID,
      supplemental_data: { related_ids: { order_id: "PAYPAL-ORDER-1" } },
      ...overrides,
    },
  };
}

/** A refund or reversal delivery: PayPal sends the refund object, carrying our reference. */
function takenBackEvent(eventType = "PAYMENT.CAPTURE.REFUNDED", overrides = {}) {
  return {
    id: "WH-EVENT-2",
    event_type: eventType,
    resource_type: "refund",
    resource: {
      id: "REFUND-1",
      status: "COMPLETED",
      amount: { value: "90.00", currency_code: "USD" },
      custom_id: ORDER_ID,
      ...overrides,
    },
  };
}

function post(body, headers = {}) {
  return new Request("https://site.test/api/paypal-webhook", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

const verifier = { verify: async () => true };

/** A database that answers the order lookup and records every other statement. */
function dbFor(order, { markReturns } = {}) {
  const calls = [];
  return {
    calls,
    query: async (text, params) => {
      calls.push({ text, params });
      if (/from orders where (id|paypal_order_id) = \$1/.test(text)) return order ? [order] : [];
      if (/update orders set status = 'paid'/.test(text)) return markReturns ?? [{ id: order && order.id }];
      return [];
    },
  };
}

test("the route is closed without a webhook id, and refuses a body it cannot verify", async () => {
  const noId = await handlePayPalWebhook(post(captureEvent()), {
    DATABASE_URL: ENV.DATABASE_URL,
    PAYPAL_CLIENT_ID: ENV.PAYPAL_CLIENT_ID,
    PAYPAL_CLIENT_SECRET: ENV.PAYPAL_CLIENT_SECRET,
  });
  assert.equal(noId.status, 503);
  assert.equal((await noId.json()).error, "webhook_not_configured");

  const db = dbFor(ORDER);
  const unverified = await handlePayPalWebhook(post(captureEvent()), ENV, { db, paypal: { verify: async () => false } });
  assert.equal(unverified.status, 401);
  assert.equal((await unverified.json()).error, "bad_signature");
  assert.deepEqual(db.calls, [], "an unverified body never reaches the database");
});

test("the signature check sees the transmission headers and the parsed event", async () => {
  let seen;
  const db = dbFor(ORDER);
  const paypal = {
    verify: async (headers, event) => {
      seen = { sig: headers.get("paypal-transmission-sig"), type: event.event_type, id: event.resource.id };
      return false;
    },
  };
  const res = await handlePayPalWebhook(post(captureEvent(), { "paypal-transmission-sig": "sig-1" }), ENV, { db, paypal });
  assert.equal(res.status, 401);
  assert.deepEqual(seen, { sig: "sig-1", type: "PAYMENT.CAPTURE.COMPLETED", id: "CAPTURE-1" });
});

test("a completed capture marks the order paid, moves stock once and queues order.paid", async () => {
  const outbound = fakeOutbound();
  const db = dbFor(ORDER);
  const res = await handlePayPalWebhook(post(captureEvent()), ENV, { db, paypal: verifier, outbound });

  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, already: false });
  const mark = db.calls.find((c) => /update orders set status = 'paid'/.test(c.text));
  assert.deepEqual(mark.params, [ORDER_ID, "COMPLETED"], "found by our own reference, recorded as PayPal's status");
  assert.match(mark.text, /set stock = greatest/, "the stock move is in the same statement, so one cannot commit without the other");
  assert.equal(db.calls.filter((c) => /set stock = greatest/.test(c.text)).length, 1, "one stock write");

  const messages = outbound.sent.filter((c) => c.kind === "message");
  assert.equal(messages.length, 1);
  assert.equal(messages[0].eventType, "order.paid");
  assert.equal(messages[0].payload.reference, ORDER_ID);
  assert.equal(messages[0].payload.totalCents, 9000);
  assert.equal(messages[0].payload.status, "COMPLETED");
  assert.equal(messages[0].options.idempotencyKey, `order-paid-${ORDER_ID}`);
});

test("a redelivered capture changes nothing the second time", async () => {
  const outbound = fakeOutbound();
  const db = dbFor({ ...ORDER, status: "paid" }, { markReturns: [] }); // the transition is already won
  const res = await handlePayPalWebhook(post(captureEvent()), ENV, { db, paypal: verifier, outbound });

  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, already: true });
  assert.equal(db.calls.length, 2, "a lookup and one settlement statement: nothing else writes");
  assert.match(db.calls[1].text, /set stock = greatest/, "the only stock move is inside the statement that matched no row");
  const messages = outbound.sent.filter((c) => c.kind === "message");
  assert.equal(messages.length, 1);
  assert.equal(messages[0].options.idempotencyKey, `order-paid-${ORDER_ID}`, "the same key swallows the duplicate");
});

/** A paid order that flips to `refunded` once, so a redelivery can be checked for a no-op. */
function refundDb(order) {
  const state = { status: order.status, refunds: 0 };
  const calls = [];
  return {
    state,
    calls,
    query: async (text, params) => {
      calls.push({ text, params });
      if (/from orders where (id|paypal_order_id) = \$1/.test(text)) return [{ ...order, status: state.status }];
      if (/update orders set status = 'refunded'/.test(text)) {
        if (state.status !== "paid") return [];
        state.status = "refunded";
        state.refunds += 1;
        return [{ id: params[0] }];
      }
      return [];
    },
  };
}

/**
 * A database that behaves like the real one: the paid transition and the stock write are one
 * statement, so a failure inside it applies neither. `failOnce` makes the first attempt fail at that
 * statement, which is the failure a split mark-then-decrement could not recover from.
 */
function settleDb(order, { failOnce = false } = {}) {
  const state = { status: order.status, stockWrites: 0, attempts: 0 };
  let fail = failOnce;
  return {
    state,
    query: async (text, params) => {
      if (/from orders where (id|paypal_order_id) = \$1/.test(text)) return [{ ...order, status: state.status }];
      if (/update orders set status = 'paid'/.test(text)) {
        state.attempts += 1;
        if (fail) {
          fail = false;
          throw new Error("stock write failed inside the settlement statement");
        }
        if (state.status === "paid") return [];
        state.status = "paid";
        if (/set stock = greatest/.test(text)) state.stockWrites += 1;
        return [{ id: params[0] }];
      }
      return [];
    },
  };
}

test("a stock write that fails leaves the order unpaid, so a retry settles it", async () => {
  const outbound = fakeOutbound();
  const db = settleDb(ORDER, { failOnce: true });

  const first = await handlePayPalWebhook(post(captureEvent()), ENV, { db, paypal: verifier, outbound });
  assert.equal(first.status, 503, "PayPal is told to deliver the event again");
  assert.equal(db.state.status, "created", "the paid mark rolled back with the stock write");
  assert.equal(outbound.sent.length, 0, "nothing is announced for an order that is not paid");

  const retry = await handlePayPalWebhook(post(captureEvent()), ENV, { db, paypal: verifier, outbound });
  assert.equal(retry.status, 200);
  assert.deepEqual(await retry.json(), { ok: true, already: false }, "the retry wins the transition it could not finish");
  assert.equal(db.state.status, "paid");
  assert.equal(db.state.stockWrites, 1, "the retry moves the stock the failed attempt could not");
  assert.equal(outbound.sent.filter((c) => c.kind === "message").length, 1);

  const again = await handlePayPalWebhook(post(captureEvent()), ENV, { db, paypal: verifier, outbound });
  assert.deepEqual(await again.json(), { ok: true, already: true });
  assert.equal(db.state.stockWrites, 1, "a further redelivery does not move it twice");
});

test("money for the wrong amount is recorded as a mismatch, never as paid", async () => {
  const outbound = fakeOutbound();
  const db = dbFor(ORDER);
  const res = await handlePayPalWebhook(post(captureEvent({ amount: { value: "1.00", currency_code: "USD" } })), ENV, {
    db,
    paypal: verifier,
    outbound,
  });

  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, reconciled: "amount_mismatch" });
  const mismatch = db.calls.find((c) => /status = 'amount_mismatch'/.test(c.text));
  assert.deepEqual(mismatch.params, [ORDER_ID]);
  assert.equal(db.calls.filter((c) => /update orders set status = 'paid'/.test(c.text)).length, 0);
  assert.equal(outbound.sent.length, 0, "nothing is announced for an amount we cannot match");
});

test("a capture with no custom_id is found by PayPal's own order id", async () => {
  const outbound = fakeOutbound();
  const db = dbFor(ORDER);
  const event = captureEvent({ custom_id: undefined });
  const res = await handlePayPalWebhook(post(event), ENV, { db, paypal: verifier, outbound });

  assert.equal(res.status, 200);
  const lookup = db.calls.find((c) => /from orders where paypal_order_id = \$1/.test(c.text));
  assert.deepEqual(lookup.params, ["PAYPAL-ORDER-1"]);
});

test("a refused capture is recorded so the buyer can retry, and ships nothing", async () => {
  const outbound = fakeOutbound();
  const db = dbFor(ORDER);
  const res = await handlePayPalWebhook(post({ ...captureEvent(), event_type: "PAYMENT.CAPTURE.DENIED" }), ENV, {
    db,
    paypal: verifier,
    outbound,
  });

  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, refused: "DENIED" });
  const recorded = db.calls.find((c) => /update orders set capture_status = \$2/.test(c.text));
  assert.deepEqual(recorded.params, [ORDER_ID, "DENIED"], "the PENDING marker is replaced, so a retry can proceed");
  assert.equal(db.calls.filter((c) => /status = 'paid'/.test(c.text)).length, 0);
  assert.equal(outbound.sent.length, 0);
});

test("a refunded capture stops counting as a paid order", async () => {
  const outbound = fakeOutbound();
  const db = refundDb({ ...ORDER, status: "paid" });

  const res = await handlePayPalWebhook(post(takenBackEvent()), ENV, { db, paypal: verifier, outbound });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, refunded: true });
  assert.equal(db.state.status, "refunded", "the sale the money came back from is no longer paid");
  assert.equal(db.state.refunds, 1);
  assert.equal(
    db.calls.filter((c) => /set status = 'paid'|set stock = greatest/.test(c.text)).length,
    0,
    "a refund never re-runs the paid path or moves the shelf",
  );
  assert.equal(outbound.sent.length, 0, "nothing is announced as a sale");

  const again = await handlePayPalWebhook(post(takenBackEvent()), ENV, { db, paypal: verifier, outbound });
  assert.equal(again.status, 200);
  assert.deepEqual(await again.json(), { ok: true, refunded: false }, "a redelivery has nothing left to flip");
  assert.equal(db.state.refunds, 1);
});

test("a reversed capture stops counting as a paid order", async () => {
  const outbound = fakeOutbound();
  const db = refundDb({ ...ORDER, status: "paid" });
  const res = await handlePayPalWebhook(post(takenBackEvent("PAYMENT.CAPTURE.REVERSED")), ENV, {
    db,
    paypal: verifier,
    outbound,
  });

  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, refunded: true });
  assert.equal(db.state.status, "refunded");
  const flip = db.calls.find((c) => /update orders set status = 'refunded'/.test(c.text));
  assert.deepEqual(flip.params, [ORDER_ID], "found by our own reference, flipped only if the order is paid");
  assert.match(flip.text, /status = 'paid'/, "the guard is what makes a repeated delivery harmless");
  assert.equal(outbound.sent.length, 0);
});

test("a refund for an order that was never paid leaves it alone", async () => {
  const outbound = fakeOutbound();
  const db = refundDb({ ...ORDER, status: "created" });
  const res = await handlePayPalWebhook(post(takenBackEvent()), ENV, { db, paypal: verifier, outbound });

  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, refunded: false });
  assert.equal(db.state.status, "created");
  assert.equal(db.state.refunds, 0);
});

test("a partial refund leaves the order paid instead of voiding it", async () => {
  const outbound = fakeOutbound();
  const db = refundDb({ ...ORDER, status: "paid" });
  const partial = takenBackEvent("PAYMENT.CAPTURE.REFUNDED", {
    amount: { value: "30.00", currency_code: "USD" },
    seller_payable_breakdown: { total_refunded_amount: { value: "30.00", currency_code: "USD" } },
  });
  const res = await handlePayPalWebhook(post(partial), ENV, { db, paypal: verifier, outbound });

  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, reconciled: "partial_refund" });
  assert.equal(db.state.status, "paid", "the buyer got some money back, not all of it: the sale stands");
  assert.equal(db.calls.filter((c) => /update orders/.test(c.text)).length, 0, "nothing is written for a partial refund");
  assert.equal(outbound.sent.length, 0);
});

test("a refund PayPal has not completed leaves the order paid", async () => {
  const outbound = fakeOutbound();
  const db = refundDb({ ...ORDER, status: "paid" });

  for (const status of ["PENDING", "FAILED", "CANCELLED"]) {
    const res = await handlePayPalWebhook(post(takenBackEvent("PAYMENT.CAPTURE.REFUNDED", { status })), ENV, {
      db,
      paypal: verifier,
      outbound,
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, reconciled: "refund_not_completed" }, `a ${status} refund`);
    assert.equal(db.state.status, "paid", `a ${status} refund has not given the money back, so the sale stands`);
  }

  assert.equal(db.calls.filter((c) => /update orders/.test(c.text)).length, 0, "nothing is written for a refund that has not completed");
  assert.equal(outbound.sent.length, 0);

  // A reversal reports the capture itself, and that money has gone back.
  const reversed = await handlePayPalWebhook(
    post(takenBackEvent("PAYMENT.CAPTURE.REVERSED", { status: "REVERSED" })),
    ENV,
    { db, paypal: verifier, outbound },
  );
  assert.deepEqual(await reversed.json(), { ok: true, refunded: true });
  assert.equal(db.state.status, "refunded");
});

test("refunds that add up to the whole total void the order on the last one", async () => {
  const outbound = fakeOutbound();
  const db = refundDb({ ...ORDER, status: "paid" });
  const refund = (id, amount, refundedTotal) =>
    takenBackEvent("PAYMENT.CAPTURE.REFUNDED", {
      id,
      amount: { value: amount, currency_code: "USD" },
      seller_payable_breakdown: { total_refunded_amount: { value: refundedTotal, currency_code: "USD" } },
    });

  const first = await handlePayPalWebhook(post(refund("REFUND-1", "45.00", "45.00")), ENV, { db, paypal: verifier, outbound });
  assert.deepEqual(await first.json(), { ok: true, reconciled: "partial_refund" });
  assert.equal(db.state.status, "paid");

  const second = await handlePayPalWebhook(post(refund("REFUND-2", "45.00", "90.00")), ENV, { db, paypal: verifier, outbound });
  assert.deepEqual(await second.json(), { ok: true, refunded: true }, "the running total is what decides, not one refund's amount");
  assert.equal(db.state.status, "refunded");
  assert.equal(db.state.refunds, 1);
});

test("a capture delivered after the refund cannot mark the order paid again", async () => {
  const outbound = fakeOutbound();
  const db = refundDb({ ...ORDER, status: "refunded" });
  const res = await handlePayPalWebhook(post(captureEvent()), ENV, { db, paypal: verifier, outbound });

  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, already: true });
  assert.equal(db.state.status, "refunded", "the sale stays refunded");
  assert.equal(
    db.calls.filter((c) => /status = 'amount_mismatch'/.test(c.text)).length,
    0,
    "a late capture does not reopen a refunded order as a mismatch either",
  );
  assert.equal(outbound.sent.length, 0, "a refunded order is not announced as a sale");
  const mark = db.calls.find((c) => /update orders set status = 'paid'/.test(c.text));
  assert.match(
    mark.text,
    /status not in \('paid', 'refunded'\)/,
    "the statement itself refuses the refunded row, so the guard holds even when the read is stale",
  );
});

test("a refund that lands before a late capture is not undone by a stale read", async () => {
  // The order read said `paid`; by the time the paid statement runs the row is `refunded`, so the
  // statement — which carries the guard asserted above — matches nothing.
  const outbound = fakeOutbound();
  const db = dbFor({ ...ORDER, status: "paid" }, { markReturns: [] });
  const res = await handlePayPalWebhook(post(captureEvent()), ENV, { db, paypal: verifier, outbound });

  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, already: true }, "nothing was marked, so nothing was won");

  const messages = outbound.sent.filter((c) => c.kind === "message");
  assert.equal(messages.length, 1);
  assert.equal(
    messages[0].options.idempotencyKey,
    `order-paid-${ORDER_ID}`,
    "the same key as the original sale, so the outbox collapses it rather than announcing money twice",
  );
});

test("an unknown order, another event type, or a capture PayPal has not completed is acknowledged and left alone", async () => {
  const outbound = fakeOutbound();

  const unknown = dbFor(null);
  const unknownRes = await handlePayPalWebhook(post(captureEvent()), ENV, { db: unknown, paypal: verifier, outbound });
  assert.equal(unknownRes.status, 200);
  assert.deepEqual(await unknownRes.json(), { ok: true, ignored: "unknown_order" });

  const other = dbFor(ORDER);
  const otherRes = await handlePayPalWebhook(post({ ...captureEvent(), event_type: "PAYMENT.SALE.COMPLETED" }), ENV, {
    db: other,
    paypal: verifier,
    outbound,
  });
  assert.equal(otherRes.status, 200);
  assert.deepEqual(await otherRes.json(), { ok: true, ignored: "PAYMENT.SALE.COMPLETED" });
  assert.equal(other.calls.filter((c) => /update orders/.test(c.text)).length, 0);

  const pending = dbFor(ORDER);
  const pendingRes = await handlePayPalWebhook(post(captureEvent({ status: "PENDING" })), ENV, { db: pending, paypal: verifier, outbound });
  assert.equal(pendingRes.status, 200);
  assert.deepEqual(await pendingRes.json(), { ok: true, ignored: "capture_pending" });
  assert.equal(pending.calls.filter((c) => /update orders/.test(c.text)).length, 0);

  assert.equal(outbound.sent.length, 0);
});

test("the signature check posts PayPal's documented fields to its verification endpoint", async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url: String(url), body: String(url).includes("oauth2") ? null : JSON.parse(init.body), auth: init.headers.authorization });
    if (String(url).includes("/v1/oauth2/token")) return new Response(JSON.stringify({ access_token: "tok" }), { status: 200 });
    return new Response(JSON.stringify({ verification_status: "SUCCESS" }), { status: 200 });
  };
  const headers = new Headers({
    "paypal-auth-algo": "SHA256withRSA",
    "paypal-cert-url": "https://cert.test/c.pem",
    "paypal-transmission-id": "t-1",
    "paypal-transmission-sig": "sig-1",
    "paypal-transmission-time": "2026-11-25T10:00:00Z",
  });
  const event = { event_type: "PAYMENT.CAPTURE.COMPLETED" };

  assert.equal(await verifyPayPalWebhook(paypalConfig(ENV), headers, event, fetchImpl), true);
  const verifyCall = seen.find((s) => s.url.includes("verify-webhook-signature"));
  assert.ok(verifyCall, "uses /v1/notifications/verify-webhook-signature, which is the endpoint PayPal documents");
  assert.deepEqual(verifyCall.body, {
    auth_algo: "SHA256withRSA",
    cert_url: "https://cert.test/c.pem",
    transmission_id: "t-1",
    transmission_sig: "sig-1",
    transmission_time: "2026-11-25T10:00:00Z",
    webhook_id: "WH-TEST-1",
    webhook_event: event,
  });
  assert.ok(seen.find((s) => s.url.includes("/v1/oauth2/token")).auth.startsWith("Basic "), "authenticated with the REST app");
});

test("the signature check is false for FAILURE, a non-2xx, or no configured webhook id", async () => {
  const respond = (status, body) => async (url) =>
    String(url).includes("/v1/oauth2/token")
      ? new Response(JSON.stringify({ access_token: "tok" }), { status: 200 })
      : new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

  assert.equal(await verifyPayPalWebhook(paypalConfig(ENV), new Headers(), {}, respond(200, { verification_status: "FAILURE" })), false);
  assert.equal(await verifyPayPalWebhook(paypalConfig(ENV), new Headers(), {}, respond(500, "nope")), false);
  assert.equal(
    await verifyPayPalWebhook(paypalConfig({ ...ENV, PAYPAL_WEBHOOK_ID: "" }), new Headers(), {}, respond(200, { verification_status: "SUCCESS" })),
    false,
    "no webhook id means nothing to verify against",
  );
});

test("a database failure answers 503, so PayPal delivers the event again", async () => {
  const outbound = fakeOutbound();
  const db = { query: async () => { throw new Error("down"); } };
  const res = await handlePayPalWebhook(post(captureEvent()), ENV, { db, paypal: verifier, outbound });
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error, "shop_unavailable");
  assert.equal(outbound.sent.length, 0);
});
