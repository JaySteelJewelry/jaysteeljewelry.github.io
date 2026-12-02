// node --test test/webhook-retry.test.mjs — the scheduled retry pump, offline: a fake outbox table,
// a fake receiver, and the bearer check on the route.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleWebhookRetry } from "../server/api/webhook-retry.mjs";
import { RETENTION_DAYS, RETENTION_ROWS, retryDueWebhooks } from "../server/webhooks.mjs";

const SECRET = `whsec_${Buffer.from("0123456789abcdef0123456789abcdef").toString("base64")}`;
const ENV = {
  DATABASE_URL: "postgres://u:p@db.test/neondb",
  WEBHOOK_URL: "https://hooks.test/jaysteel",
  WEBHOOK_SECRET: SECRET,
};

/**
 * An in-memory `webhook_deliveries`: the rows the pump reads and the statements it can run. Any other
 * statement is a bug in this test, not a silent pass.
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
      if (/offset \$1/.test(text)) { // the count cap: skip the newest $1 finished rows, delete the rest
        const keep = Number(params[0]);
        const dated = (row) => new Date(row.delivered_at || row.next_attempt_at).getTime();
        const finished = [...table.entries()]
          .filter(([, row]) => row.status !== "pending")
          .sort((a, b) => dated(b[1]) - dated(a[1]) || (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0));
        const gone = [];
        for (const [id] of finished.slice(keep)) {
          gone.push({ event_id: id });
          table.delete(id);
        }
        return gone;
      }
      if (/delete from webhook_deliveries/.test(text)) {
        const cutoff = Date.now() - Number(params[0]) * 86_400_000;
        const gone = [];
        for (const [id, row] of table) {
          if (row.status === "pending") continue;
          const dated = row.delivered_at || row.next_attempt_at;
          if (new Date(dated).getTime() < cutoff) {
            gone.push({ event_id: id });
            table.delete(id);
          }
        }
        return gone;
      }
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
        row.delivered_at = new Date();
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

/** A log with two rows past retention, one recent delivery, and one due queue row. */
function agedLog() {
  const old = new Date(Date.now() - (RETENTION_DAYS + 1) * 86_400_000);
  return outbox([
    paidRow({ event_id: "delivered-old", status: "delivered", delivered_at: old }),
    paidRow({ event_id: "failed-old", status: "failed", next_attempt_at: old }),
    paidRow({ event_id: "delivered-recent", status: "delivered", delivered_at: new Date() }),
    paidRow({ event_id: "queued", next_attempt_at: new Date(Date.now() - 60_000) }),
  ]);
}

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

test("the pump trims the delivery log and never the queue", async () => {
  const { db, table } = agedLog();
  const { fetch, calls } = receiver();

  const result = await retryDueWebhooks(ENV, { db, fetch });

  assert.deepEqual(result, { ok: true, retried: 1, delivered: 1 });
  assert.equal(calls.length, 1, "only the due row was sent");
  assert.deepEqual([...table.keys()].sort(), ["delivered-recent", "queued"], "old finished rows are gone, the queue is not");
  assert.equal(table.get("queued").status, "delivered", "the due row survived the trim because it was still pending, then went out");
});

test("a trim that cannot run is a warning, not a failed retry run", async () => {
  const { db } = outbox([paidRow()]);
  const { fetch } = receiver();
  const failingTrim = {
    query: async (text, params) => {
      if (/delete from webhook_deliveries/.test(text)) throw new Error("permission denied for table webhook_deliveries");
      return db.query(text, params);
    },
  };

  const result = await retryDueWebhooks(ENV, { db: failingTrim, fetch });

  assert.deepEqual(result, { ok: true, retried: 1, delivered: 1 }, "the delivery went out; only the trim failed");
});

test("the log is capped by count, so a busy shop cannot outgrow a fixed window", async () => {
  const id = (i) => `log-${String(i).padStart(4, "0")}`;
  const newest = Date.now();
  const finished = Array.from({ length: RETENTION_ROWS + 5 }, (_, i) =>
    paidRow({ event_id: id(i), status: "delivered", delivered_at: new Date(newest - i * 60_000) }),
  );
  const { db, table } = outbox([
    ...finished,
    paidRow({ event_id: "queued", next_attempt_at: new Date(Date.now() + 3_600_000) }),
  ]);
  const { fetch, calls } = receiver();

  const result = await retryDueWebhooks(ENV, { db, fetch });

  assert.deepEqual(result, { ok: true, retried: 0, delivered: 0 }, "nothing is due");
  assert.equal(calls.length, 0);
  assert.equal(table.size, RETENTION_ROWS + 1, "the newest RETENTION_ROWS finished rows, plus the queue");
  assert.ok(table.has(id(0)), "the newest delivery is kept");
  assert.ok(table.has(id(RETENTION_ROWS - 1)), "the cap's last kept row is kept");
  assert.ok(!table.has(id(RETENTION_ROWS)), "the next row past the cap is gone");
  assert.equal(table.get("queued").status, "pending", "a pending row is neither counted nor trimmed");
});

test("webhooks switched off still trims the log, so the table cannot grow while paused", async () => {
  const { db, table } = agedLog();
  const { fetch, calls } = receiver();

  // The shop stopped delivering, not documenting: no WEBHOOK_URL or WEBHOOK_SECRET, only a database.
  const result = await retryDueWebhooks({ DATABASE_URL: ENV.DATABASE_URL }, { db, fetch });

  assert.deepEqual(result, { ok: false, reason: "webhooks_not_configured" });
  assert.equal(calls.length, 0, "nothing is POSTed while delivery is off");
  assert.deepEqual(
    [...table.keys()].sort(),
    ["delivered-recent", "queued"],
    "the old log still ages out, and the untouchable queue is still there",
  );
  assert.equal(table.get("queued").status, "pending", "a paused shop's queue waits for delivery to come back");
});

test("the pump does nothing while webhooks are not configured", async () => {
  assert.deepEqual(await retryDueWebhooks({}, {}), { ok: false, reason: "webhooks_not_configured" });
  // A connection string that cannot be parsed is answered, not thrown: the scheduler gets a result.
  assert.deepEqual(
    await retryDueWebhooks({ DATABASE_URL: "not-a-postgres-url" }, {}),
    { ok: false, reason: "webhooks_not_configured" },
  );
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
