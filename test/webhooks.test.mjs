// node --test test/webhooks.test.mjs — outbound webhooks, offline: a fake outbox table and a fake
// receiver, no network. The signature is checked the way a receiver checks it, with its own HMAC.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  MAX_ATTEMPTS,
  WEBHOOK_EVENTS,
  eventId,
  isWebhookConfigured,
  sendWebhook,
  webhookConfig,
} from "../server/webhooks.mjs";
import { handleSubscribe } from "../server/api/subscribe.mjs";
import { handleCapture } from "../server/api/capture.mjs";

/** base64 secret, `whsec_` prefix and all, exactly as a receiver is given it. */
const SECRET = `whsec_${Buffer.from("0123456789abcdef0123456789abcdef").toString("base64")}`;
const ENV = {
  DATABASE_URL: "postgres://u:p@db.test/neondb",
  SITE_ORIGIN: "https://site.test",
  WEBHOOK_URL: "https://hooks.test/jaysteel",
  WEBHOOK_SECRET: SECRET,
};

/**
 * An in-memory `webhook_deliveries`: enough of the SQL to run the outbox, and the rows so a test can
 * look at what the module believes. Any other statement is a bug in this test, not a silent pass.
 */
function outbox() {
  const rows = new Map();
  const statements = [];
  const db = {
    query: async (text, params = []) => {
      statements.push({ text, params });
      if (/insert into webhook_deliveries/.test(text)) {
        const [id, eventType, payload] = params;
        if (rows.has(id)) return [];
        rows.set(id, {
          event_id: id,
          event_type: eventType,
          payload: JSON.parse(payload),
          status: "pending",
          attempts: 0,
          next_attempt_at: new Date(0),
          last_status: null,
          last_error: null,
          delivered_at: null,
        });
        return [{ event_id: id }];
      }
      if (/set attempts = attempts \+ 1/.test(text)) {
        const row = rows.get(params[0]);
        if (!row || row.status !== "pending") return [];
        row.attempts += 1;
        return [{ attempts: row.attempts }];
      }
      if (/set status = 'delivered'/.test(text)) {
        const row = rows.get(params[0]);
        if (!row) return [];
        Object.assign(row, { status: "delivered", last_status: params[1], last_error: null, delivered_at: new Date() });
        return [{ event_id: row.event_id }];
      }
      if (/set last_status = \$2/.test(text)) {
        const row = rows.get(params[0]);
        if (!row) return [];
        Object.assign(row, {
          last_status: params[1],
          last_error: params[2],
          status: params[3] ? "failed" : "pending",
          next_attempt_at: new Date(Date.now() + Number(params[4]) * 1000),
        });
        return [{ event_id: row.event_id }];
      }
      if (/from webhook_deliveries where event_id = \$1/.test(text)) {
        const row = rows.get(params[0]);
        return row ? [{ status: row.status, attempts: row.attempts, next_attempt_at: row.next_attempt_at }] : [];
      }
      if (/where status = 'pending' and next_attempt_at <= now\(\)/.test(text)) {
        return [...rows.values()]
          .filter((row) => row.status === "pending" && new Date(row.next_attempt_at).getTime() <= Date.now())
          .slice(0, Number(params[0] || 3))
          .map((row) => ({ event_id: row.event_id, event_type: row.event_type, payload: row.payload }));
      }
      throw new Error(`unexpected SQL in the fake outbox: ${String(text).trim().split("\n")[0]}`);
    },
  };
  return { db, rows, statements };
}

/** A stand-in for the endpoint: records each POST and answers with whatever the test says. */
function receiver(respond = () => ({ status: 200 })) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const call = { url, init, body: init.body, headers: init.headers };
    calls.push(call);
    const reply = respond(call, calls.length);
    if (reply.throws) throw new Error(reply.throws);
    return new Response(reply.body ?? "", { status: reply.status ?? 200 });
  };
  return { fetch: fetchImpl, calls };
}

/** A stand-in for sendWebhook, for the handler tests: records what a route asked to announce. */
function fakeOutbound() {
  const sent = [];
  const outbound = async (eventType, payload, env, deps) => {
    sent.push({ kind: "message", eventType, payload, options: deps });
    return { sent: true, id: deps && deps.idempotencyKey };
  };
  outbound.sent = sent;
  return outbound;
}

test("webhooks stay off until an https endpoint and a secret are both set", () => {
  assert.deepEqual(webhookConfig({}), { url: "", secret: "" });
  assert.equal(isWebhookConfigured({}), false);
  assert.equal(isWebhookConfigured({ WEBHOOK_URL: ENV.WEBHOOK_URL }), false, "a secret is not optional");
  assert.equal(isWebhookConfigured({ WEBHOOK_SECRET: SECRET }), false, "neither is the endpoint");
  assert.equal(isWebhookConfigured(ENV), true);
  assert.equal(
    isWebhookConfigured({ WEBHOOK_URL: "http://hooks.test/x", WEBHOOK_SECRET: SECRET }),
    false,
    "https only: order details never travel in the clear",
  );
  assert.equal(
    isWebhookConfigured({ WEBHOOK_URL: "http://localhost:8787/hook", WEBHOOK_SECRET: SECRET }),
    true,
    "loopback http is fine for a receiver on the same machine",
  );
});

test("with no endpoint nothing is queued, and the caller is not told a lie", async () => {
  const box = outbox();
  const result = await sendWebhook("order.paid", { reference: "r" }, {}, { db: box.db });
  assert.deepEqual(result, { sent: false, reason: "webhooks_not_configured" });
  assert.equal(box.statements.length, 0, "the outbox is not even touched");
});

test("an event is delivered once, signed so a receiver can verify it", async () => {
  const box = outbox();
  const hooks = receiver();
  const result = await sendWebhook(
    WEBHOOK_EVENTS.orderPaid,
    { reference: "ref-1", totalCents: 4800, status: "COMPLETED" },
    ENV,
    { db: box.db, fetch: hooks.fetch, idempotencyKey: "order-paid-ref-1" },
  );

  assert.deepEqual(result, { sent: true, id: "order-paid-ref-1" });
  assert.equal(hooks.calls.length, 1);
  const [call] = hooks.calls;
  assert.equal(call.url, ENV.WEBHOOK_URL);
  assert.equal(call.init.method, "POST");
  assert.equal(call.headers["content-type"], "application/json");
  assert.equal(call.headers["webhook-id"], "order-paid-ref-1");
  assert.equal(call.headers["webhook-event-type"], "order.paid");
  assert.match(call.headers["webhook-timestamp"], /^\d{10}$/);
  assert.deepEqual(JSON.parse(call.body), {
    type: "order.paid",
    data: { reference: "ref-1", totalCents: 4800, status: "COMPLETED" },
  });

  // Verified the way a receiver verifies it: HMAC-SHA256 over "id.timestamp.body", base64, `v1,`.
  const expected = createHmac("sha256", Buffer.from(SECRET.slice("whsec_".length), "base64"))
    .update(`${call.headers["webhook-id"]}.${call.headers["webhook-timestamp"]}.${call.body}`)
    .digest("base64");
  assert.equal(call.headers["webhook-signature"], `v1,${expected}`);

  const row = box.rows.get("order-paid-ref-1");
  assert.equal(row.status, "delivered");
  assert.equal(row.last_status, 200);
  assert.ok(row.delivered_at, "the delivery log says when it went out");
});

test("the same key is never delivered twice", async () => {
  const box = outbox();
  const hooks = receiver();
  const send = () =>
    sendWebhook(WEBHOOK_EVENTS.orderPaid, { reference: "ref-1" }, ENV, {
      db: box.db,
      fetch: hooks.fetch,
      idempotencyKey: "order-paid-ref-1",
    });

  assert.equal((await send()).sent, true);
  assert.deepEqual(await send(), { sent: false, id: "order-paid-ref-1", reason: "already_delivered" });
  assert.equal(hooks.calls.length, 1, "a retried request or a redelivered PayPal event announces nothing");
});

test("an event with no key of its own still gets a stable one", async () => {
  const box = outbox();
  const hooks = receiver();
  const first = await sendWebhook("order.created", { reference: "r1" }, ENV, { db: box.db, fetch: hooks.fetch });
  const second = await sendWebhook("order.created", { reference: "r1" }, ENV, { db: box.db, fetch: hooks.fetch });
  assert.match(first.id, /^[0-9a-f]{32}$/);
  assert.equal(first.id, second.id);
  assert.equal(hooks.calls.length, 1);
});

test("a receiver that answers 500 leaves the event queued, not lost", async () => {
  const box = outbox();
  const hooks = receiver(() => ({ status: 500, body: "down" }));
  const result = await sendWebhook(WEBHOOK_EVENTS.orderPaid, { reference: "r" }, ENV, {
    db: box.db,
    fetch: hooks.fetch,
    idempotencyKey: "order-paid-r",
  });

  assert.deepEqual(result, { sent: false, id: "order-paid-r", reason: "delivery_failed" });
  const row = box.rows.get("order-paid-r");
  assert.equal(row.status, "pending");
  assert.equal(row.attempts, 1);
  assert.equal(row.last_status, 500);
  assert.equal(row.delivered_at, null);
  assert.ok(new Date(row.next_attempt_at).getTime() > Date.now(), "the retry waits instead of hammering");
});

test("an unreachable endpoint is a retry too, not an exception in the buyer's request", async () => {
  const box = outbox();
  const result = await sendWebhook(WEBHOOK_EVENTS.orderCreated, { reference: "r" }, ENV, {
    db: box.db,
    fetch: async () => {
      throw new Error("getaddrinfo ENOTFOUND hooks.test");
    },
    idempotencyKey: "order-created-r",
  });

  assert.equal(result.reason, "delivery_failed");
  const row = box.rows.get("order-created-r");
  assert.equal(row.status, "pending");
  assert.equal(row.last_status, null);
  assert.match(row.last_error, /ENOTFOUND/);
});

test("the next event retries what is due", async () => {
  const box = outbox();
  let up = false;
  const hooks = receiver(() => (up ? { status: 200 } : { status: 503 }));

  await sendWebhook(WEBHOOK_EVENTS.subscriberCreated, { email: "a@b.co" }, ENV, {
    db: box.db,
    fetch: hooks.fetch,
    idempotencyKey: "signup-a",
  });
  assert.equal(box.rows.get("signup-a").status, "pending");

  // The wait has elapsed and the endpoint is back.
  box.rows.get("signup-a").next_attempt_at = new Date(0);
  up = true;
  const second = await sendWebhook(WEBHOOK_EVENTS.subscriberCreated, { email: "c@d.co" }, ENV, {
    db: box.db,
    fetch: hooks.fetch,
    idempotencyKey: "signup-c",
  });

  assert.equal(second.sent, true);
  assert.equal(box.rows.get("signup-a").status, "delivered", "the older event goes out with the newer one");
  assert.equal(hooks.calls.length, 3);
});

test("a delivery is given up on after MAX_ATTEMPTS, and says so", async () => {
  const box = outbox();
  const hooks = receiver(() => ({ status: 500 }));
  const send = () =>
    sendWebhook(WEBHOOK_EVENTS.orderPaid, { reference: "r" }, ENV, {
      db: box.db,
      fetch: hooks.fetch,
      idempotencyKey: "order-paid-r",
    });

  for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
    const row = box.rows.get("order-paid-r");
    if (row) row.next_attempt_at = new Date(0);
    await send();
  }

  const row = box.rows.get("order-paid-r");
  assert.equal(row.attempts, MAX_ATTEMPTS);
  assert.equal(row.status, "failed");
  assert.deepEqual(await send(), { sent: false, id: "order-paid-r", reason: "gave_up" });
  assert.equal(hooks.calls.length, MAX_ATTEMPTS);
});

test("a new signup is announced as subscriber.created, a repeat is not", async () => {
  const outbound = fakeOutbound();
  const post = (email) =>
    new Request("https://site.test/api/subscribe", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://site.test" },
      body: JSON.stringify({ email, source: "home" }),
    });

  let rows = [{ email: "me@example.com" }];
  const db = { query: async () => rows };
  const res = await handleSubscribe(post("Me@Example.com"), ENV, { db, outbound });
  assert.equal(res.status, 202);
  assert.equal(outbound.sent.length, 1);
  assert.equal(outbound.sent[0].eventType, "subscriber.created");
  assert.equal(outbound.sent[0].payload.email, "me@example.com");
  assert.equal(outbound.sent[0].payload.source, "home");
  assert.match(outbound.sent[0].options.idempotencyKey, /^subscriber-created-[0-9a-f]{32}$/);
  assert.equal(eventId("me@example.com").length, 32);

  rows = [];
  await handleSubscribe(post("me@example.com"), ENV, { db, outbound });
  assert.equal(outbound.sent.length, 1, "an address already on the list is not a new event");
});

const captureReq = () =>
  new Request("https://site.test/api/capture", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://site.test" },
    body: JSON.stringify({ orderID: "PAYPAL-1" }),
  });

test("a capture that marks the order paid decrements stock once and announces once", async () => {
  const outbound = fakeOutbound();
  const writes = [];
  let markParams;
  const db = {
    query: async (text, params) => {
      if (/select id, total_cents/.test(text)) return [{ id: "order-1", total_cents: 9000, status: "created", capture_status: null }];
      writes.push({ text, params });
      if (/update orders set status = 'paid'/.test(text)) {
        markParams = params;
        return [{ id: "order-1" }];
      }
      return [];
    },
  };
  const paypal = { capture: async () => ({ status: "COMPLETED", amountCents: 9000 }) };
  const res = await handleCapture(captureReq(), ENV, { db, paypal, outbound });
  assert.equal(res.status, 200);
  assert.deepEqual(markParams, ["order-1", "COMPLETED"], "PayPal's status is recorded with the paid row");
  assert.equal(writes.length, 1, "one write: the paid mark and the stock move are the same statement");
  assert.match(writes[0].text, /set stock = greatest/, "stock moves in the statement that marks the order paid");
  assert.equal(outbound.sent.length, 1);
  assert.equal(outbound.sent[0].eventType, "order.paid");
  assert.equal(outbound.sent[0].options.idempotencyKey, "order-paid-order-1");
});

test("a capture that loses the paid transition does not decrement stock a second time", async () => {
  const outbound = fakeOutbound();
  const writes = [];
  const db = {
    query: async (text) => {
      if (/select id, total_cents/.test(text)) return [{ id: "order-1", total_cents: 9000, status: "created" }];
      writes.push(text);
      if (/update orders set status = 'paid'/.test(text)) return []; // another request already won it
      return [];
    },
  };
  const paypal = { capture: async () => ({ status: "COMPLETED", amountCents: 9000 }) };
  const res = await handleCapture(captureReq(), ENV, { db, paypal, outbound });
  assert.equal(res.status, 200);
  assert.equal(writes.length, 1, "nothing follows the transition statement");
  assert.match(writes[0], /set stock = greatest/, "and the only stock move is the one inside it, which matched no row");
});

test("a capture PayPal has not completed is refused: no paid mark, no stock, no event", async () => {
  const outbound = fakeOutbound();
  const writes = [];
  const db = {
    query: async (text, params) => {
      if (/select id, total_cents/.test(text)) return [{ id: "order-1", total_cents: 9000, status: "created", capture_status: null }];
      writes.push({ text, params });
      return [];
    },
  };
  const paypal = { capture: async () => ({ status: "PENDING", amountCents: 9000 }) };
  const res = await handleCapture(captureReq(), ENV, { db, paypal, outbound });
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { error: "capture_not_completed", status: "PENDING" });
  assert.ok(!writes.some((w) => /status = 'paid'|set stock/.test(w.text)), "no paid mark and no stock write");
  const recorded = writes.find((w) => /where id = \$1 and status = 'created'/.test(w.text));
  assert.deepEqual(recorded.params, ["order-1", "PENDING"], "the unpaid status stays visible on the order");
  assert.equal(outbound.sent.length, 0, "no order.paid for money that did not arrive");
});

test("a retry of a pending capture is answered without asking PayPal to capture it again", async () => {
  const outbound = fakeOutbound();
  const db = {
    query: async (text) => {
      if (/select id, total_cents/.test(text)) return [{ id: "order-1", total_cents: 9000, status: "created", capture_status: "PENDING" }];
      throw new Error(`a pending capture must not write: ${text}`);
    },
  };
  const paypal = {
    capture: async () => {
      throw new Error("PayPal refuses a second capture of a pending order");
    },
  };
  const res = await handleCapture(captureReq(), ENV, { db, paypal, outbound });
  assert.equal(res.status, 409, "not a 502: the money is on its way and the webhook will settle it");
  assert.deepEqual(await res.json(), { error: "capture_not_completed", status: "PENDING", pending: true });
  assert.equal(outbound.sent.length, 0, "nothing is announced for money that has not arrived");
});

test("a retried capture writes nothing, and re-queues order.paid under the same key", async () => {
  const outbound = fakeOutbound();
  const db = {
    query: async (text) => {
      if (/select id, total_cents/.test(text)) return [{ id: "order-1", total_cents: 9000, status: "paid", capture_status: "PENDING" }];
      throw new Error(`a retried capture must not write: ${text}`);
    },
  };
  const paypal = {
    capture: async () => {
      throw new Error("a paid order must not be captured again");
    },
  };
  const res = await handleCapture(captureReq(), ENV, { db, paypal, outbound });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).already, true);
  assert.equal(outbound.sent.length, 1, "the retry can recover a paid event whose first send failed");
  assert.equal(outbound.sent[0].eventType, "order.paid");
  assert.equal(outbound.sent[0].payload.reference, "order-1");
  assert.equal(outbound.sent[0].payload.status, "PENDING", "the recovered event says what the first one would have");
  assert.equal(outbound.sent[0].options.idempotencyKey, "order-paid-order-1");
});

test("a database failure still answers 503 and announces nothing", async () => {
  const outbound = fakeOutbound();
  const db = {
    query: async () => {
      throw new Error("down");
    },
  };
  const res = await handleSubscribe(
    new Request("https://site.test/api/subscribe", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "me@example.com" }),
    }),
    ENV,
    { db, outbound },
  );
  assert.equal(res.status, 503);
  assert.equal(outbound.sent.length, 0);
});
