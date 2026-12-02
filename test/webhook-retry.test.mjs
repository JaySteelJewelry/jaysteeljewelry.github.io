// node --test test/webhook-retry.test.mjs — the scheduled retry pump, offline: a fake outbox table,
// a fake receiver, and the bearer check on the route.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleWebhookRetry } from "../server/api/webhook-retry.mjs";
import { retryDueWebhooks } from "../server/webhooks.mjs";

const SECRET = `whsec_${Buffer.from("0123456789abcdef0123456789abcdef").toString("base64")}`;
const ENV = {
  DATABASE_URL: "postgres://u:p@db.test/neondb",
  WEBHOOK_URL: "https://hooks.test/jaysteel",
  WEBHOOK_SECRET: SECRET,
};

/**
 * An in-memory `webhook_deliveries`: the rows the pump reads and the four statements it can run.
 * Any other statement is a bug in this test, not a silent pass.
 */
function outbox(rows = []) {
  const table = new Map(
    rows.map((row) => [
      row.event_id,
      { status: "pending", attempts: 0, next_attempt_at: new Date(0), ...row },
    ]),
  );
  const db = {
    query: async (text, params = []) => {
      if (/where status = 'pending' and next_attempt_at <= now\(\)/.test(text)) {
        return [...table.values()]
          .filter((row) => row.status === "pending" && new Date(row.next_attempt_at).getTime() <= Date.now())
          .slice(0, Number(params[0] || 3))
          .map((row) => ({ event_id: row.event_id, event_type: row.event_type, payload: row.payload }));
      }
      if (/set attempts = attempts \+ 1/.test(text)) {
        const row = table.get(params[0]);
        if (!row || row.status !== "pending") return [];
        row.attempts += 1;
        return [{ attempts: row.attempts }];
      }
      if (/set status = 'delivered'/.test(text)) {
        const row = table.get(params[0]);
        if (!row) return [];
        row.status = "delivered";
        row.last_status = params[1];
        return [{ event_id: row.event_id }];
      }
      if (/set last_status = \$2/.test(text)) {
        const row = table.get(params[0]);
        if (!row) return [];
        row.last_status = params[1];
        row.status = params[3] ? "failed" : "pending";
        row.next_attempt_at = new Date(Date.now() + Number(params[4]) * 1000);
        return [{ event_id: row.event_id }];
      }
      throw new Error(`unexpected SQL in the fake outbox: ${String(text).trim().split("\n")[0]}`);
    },
  };
  return { db, table };
}

function receiver({ status = 200 } = {}) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return new Response(status === 200 ? "ok" : "nope", { status });
  };
  return { fetch, calls };
}

function retryRequest(authorization) {
  return new Request("https://site.test/api/webhook-retry", {
    method: "POST",
    headers: authorization ? { authorization } : {},
  });
}

const paidRow = (overrides = {}) => ({
  event_id: "order-paid-1",
  event_type: "order.paid",
  payload: { reference: "r1" },
  ...overrides,
});

test("the pump retries a due delivery with no new event to carry it", async () => {
  const { db, table } = outbox([paidRow()]);
  const { fetch, calls } = receiver();

  const result = await retryDueWebhooks(ENV, { db, fetch });

  assert.deepEqual(result, { ok: true, retried: 1, delivered: 1 });
  assert.equal(calls.length, 1, "one POST, made by the pump itself");
  assert.deepEqual(calls[0].body, { type: "order.paid", data: { reference: "r1" } });
  assert.match(calls[0].init.headers["webhook-signature"], /^v1,/);
  assert.equal(table.get("order-paid-1").status, "delivered");
});

test("the pump leaves a delivery still inside its backoff alone", async () => {
  const { db, table } = outbox([paidRow({ next_attempt_at: new Date(Date.now() + 60_000) })]);
  const { fetch, calls } = receiver();

  const result = await retryDueWebhooks(ENV, { db, fetch });

  assert.deepEqual(result, { ok: true, retried: 0, delivered: 0 });
  assert.equal(calls.length, 0);
  assert.equal(table.get("order-paid-1").status, "pending");
});

test("a failing endpoint pushes the retry out instead of spinning on the same row", async () => {
  const { db, table } = outbox([paidRow()]);
  const { fetch, calls } = receiver({ status: 500 });

  const result = await retryDueWebhooks(ENV, { db, fetch });

  assert.deepEqual(result, { ok: true, retried: 1, delivered: 0 });
  assert.equal(calls.length, 1, "the failed row is not retried again in the same run");
  const row = table.get("order-paid-1");
  assert.equal(row.status, "pending");
  assert.ok(new Date(row.next_attempt_at).getTime() > Date.now(), "the next attempt is in the future");
});

test("the pump does nothing while webhooks are not configured", async () => {
  assert.deepEqual(await retryDueWebhooks({}, {}), { ok: false, reason: "webhooks_not_configured" });
  assert.deepEqual(
    await retryDueWebhooks({ ...ENV, WEBHOOK_URL: "http://hooks.test/jaysteel" }, {}),
    { ok: false, reason: "insecure_endpoint" },
  );
});

test("the route refuses everyone without the scheduler's exact bearer secret", async () => {
  const env = { ...ENV, CRON_SECRET: "scheduler-secret" };
  const { db } = outbox([paidRow()]);
  const { fetch } = receiver();

  for (const header of [undefined, "Bearer", "Bearer scheduler-secret-longer", "Basic scheduler-secret", "scheduler-secret"]) {
    const res = await handleWebhookRetry(retryRequest(header), env, { db, fetch });
    assert.equal(res.status, 401, `${header || "no header"} is not the scheduler`);
    assert.deepEqual(await res.json(), { error: "unauthorized" });
  }
});

test("the route is closed while no scheduler secret is set", async () => {
  const res = await handleWebhookRetry(retryRequest("Bearer anything"), ENV, { ...outbox([]), fetch: receiver().fetch });
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { error: "retry_not_configured" });
});

test("the route runs the pump and answers its counts", async () => {
  const env = { ...ENV, CRON_SECRET: "scheduler-secret" };
  const { db } = outbox([paidRow()]);
  const { fetch, calls } = receiver();

  const res = await handleWebhookRetry(retryRequest("Bearer scheduler-secret"), env, { db, fetch });

  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, retried: 1, delivered: 1 });
  assert.equal(calls.length, 1);
});

test("webhooks switched off is an empty run, not a failed one", async () => {
  const res = await handleWebhookRetry(retryRequest("Bearer scheduler-secret"), { CRON_SECRET: "scheduler-secret" }, {});
  assert.equal(res.status, 200, "the scheduler must not treat a closed shop as a broken route");
  assert.deepEqual(await res.json(), { ok: false, reason: "webhooks_not_configured" });
});

test("a broken outbox answers 503, so the scheduler's run shows as failed", async () => {
  const db = { query: async () => { throw new Error("down"); } };
  const env = { ...ENV, CRON_SECRET: "scheduler-secret" };
  const res = await handleWebhookRetry(retryRequest("Bearer scheduler-secret"), env, { db, fetch: receiver().fetch });
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { ok: false, reason: "outbox_failed" });
});

test("only POST and GET are accepted", async () => {
  const env = { ...ENV, CRON_SECRET: "scheduler-secret" };
  const res = await handleWebhookRetry(new Request("https://site.test/api/webhook-retry", { method: "PUT" }), env);
  assert.equal(res.status, 405);
  assert.equal(res.headers.get("allow"), "POST, GET");
});
