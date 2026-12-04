// scripts/verify-outbox-sql.mjs — the webhook outbox's SQL, run against a real Postgres.
//
// `test/webhook-retry.test.mjs` drives the pump through a fake table: that proves the logic, not the
// SQL. A statement with a typo, a wrong cast, a bad `order by` or a `where` clause that trims the
// queue passes there and fails on the first scheduled run. This script applies `db/schema.sql` and
// executes the statements `server/webhooks.mjs` exports, with their parameters, so Postgres itself
// checks the queue, the backoff ladder, the age prune and the count cap. No server, no connection
// string, no network: PGlite is the Postgres engine compiled to WebAssembly, in this process.
//
//   npm ci && npm run check:outbox        # test.yml runs the same thing
//
// PGlite is the repo's only dependency, it is dev-only, and nothing it installs ships or runs in the
// API. Exits non-zero when a check fails, so CI can gate on it.
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import {
  OUTBOX_CAP,
  OUTBOX_CLAIM,
  OUTBOX_DUE,
  OUTBOX_PRUNE,
  OUTBOX_QUEUE,
  OUTBOX_READ,
  RETENTION_DAYS,
  RETENTION_ROWS,
  retryDueWebhooks,
  sendWebhook,
} from "../server/webhooks.mjs";

const SCHEMA = readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8");
const SECRET = `whsec_${Buffer.from("0123456789abcdef0123456789abcdef").toString("base64")}`;
const ENV = { WEBHOOK_URL: "https://hooks.test/jaysteel", WEBHOOK_SECRET: SECRET };
/** Delivery switched off, with a database: the trim belongs to the table, not to the receiver. */
const OFF = { WEBHOOK_URL: "", WEBHOOK_SECRET: "" };

let checks = 0;
let failed = 0;

/** @param {string} name */
function section(name) {
  console.log(`\n${name}`);
}

/**
 * @param {string} name
 * @param {boolean} ok
 * @param {string} [detail]
 */
function check(name, ok, detail = "") {
  checks += 1;
  if (ok) {
    console.log(`  ok   ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

/** A fresh in-memory database with the shipped schema applied, and the `query` shape the server uses. */
async function fresh() {
  const pg = new PGlite();
  await pg.exec(SCHEMA);
  const db = { query: async (text, params = []) => (await pg.query(text, params)).rows };
  return { pg, db };
}

/** @param {number} [status] */
function receiver(status = 200) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(status === 200 ? "ok" : "nope", { status });
  };
  return { fetch, calls };
}

/**
 * One row, with `next` as a SQL expression so a test can backdate or push out its next attempt.
 * @param {PGlite} pg
 * @param {{id:string,status?:string,attempts?:number,next?:string,deliveredAt?:string|null}} row
 */
async function insert(pg, { id, status = "pending", attempts = 0, next = "now()", deliveredAt = null }) {
  const payload = JSON.stringify({ reference: id });
  if (deliveredAt) {
    await pg.query(
      `insert into webhook_deliveries (event_id, event_type, payload, status, attempts, next_attempt_at, delivered_at)
       values ($1, 'order.paid', $2::jsonb, $3, $4, now(), now() - $5::interval)`,
      [id, payload, status, attempts, deliveredAt],
    );
    return;
  }
  await pg.query(
    `insert into webhook_deliveries (event_id, event_type, payload, status, attempts, next_attempt_at)
     values ($1, 'order.paid', $2::jsonb, $3, $4, ${next})`,
    [id, payload, status, attempts],
  );
}

// --- db/schema.sql -------------------------------------------------------------------------------
section("schema");
{
  const { pg } = await fresh();
  const cols = await pg.query(
    `select column_name from information_schema.columns where table_name = 'webhook_deliveries'`,
  );
  check("db/schema.sql applies and creates webhook_deliveries", cols.rows.length === 10, `cols=${cols.rows.length}`);
  await pg.close();
}

// --- queue, claim, delivered, and the idempotent conflict -----------------------------------------
section("queue and delivery");
{
  const { pg, db } = await fresh();
  const { fetch, calls } = receiver(200);
  const sent = await sendWebhook("order.paid", { reference: "r1" }, ENV, { db, fetch, idempotencyKey: "order-paid-1" });
  check("sendWebhook delivers and records the row", sent.sent === true && calls.length === 1, JSON.stringify(sent));

  const [row] = await db.query(
    `select status, attempts, last_status, delivered_at from webhook_deliveries where event_id = $1`,
    ["order-paid-1"],
  );
  check(
    "the delivered row records status, attempts, last_status and delivered_at",
    row.status === "delivered" && Number(row.attempts) === 1 && Number(row.last_status) === 200 && row.delivered_at != null,
    JSON.stringify(row),
  );

  const again = await sendWebhook("order.paid", { reference: "r1" }, ENV, { db, fetch, idempotencyKey: "order-paid-1" });
  check("a repeat key answers already_delivered and sends nothing", again.reason === "already_delivered" && calls.length === 1, JSON.stringify(again));

  const conflicted = await db.query(OUTBOX_QUEUE, ["order-paid-1", "order.paid", JSON.stringify({ reference: "r1" })]);
  check("OUTBOX_QUEUE's `on conflict do nothing returning` returns no row", Array.isArray(conflicted) && conflicted.length === 0, JSON.stringify(conflicted));

  const read = await db.query(OUTBOX_READ, ["order-paid-1"]);
  check("OUTBOX_READ finds the key it refused to queue", read.length === 1 && read[0].status === "delivered", JSON.stringify(read));
  await pg.close();
}

// --- the backoff ladder, one real retry at a time ------------------------------------------------
section("backoff ladder");
{
  const { pg, db } = await fresh();
  const { fetch } = receiver(500);
  await insert(pg, { id: "ladder" });
  const expected = [30, 120, 600, 3600, 21600];
  const seenStatus = [];
  for (let i = 0; i < expected.length; i++) {
    const result = await retryDueWebhooks(ENV, { db, fetch });
    check(`attempt ${i + 1}: retried once, not delivered`, result.retried === 1 && result.delivered === 0, JSON.stringify(result));

    const [row] = await db.query(
      `select status, attempts, extract(epoch from (next_attempt_at - now())) as wait, last_status, last_error
         from webhook_deliveries where event_id = 'ladder'`,
    );
    const wait = Number(row.wait);
    check(
      `attempt ${i + 1}: waits ≈ ${expected[i]}s, records 500 and attempt ${i + 1}`,
      Math.abs(wait - expected[i]) <= 2 && Number(row.last_status) === 500 && Number(row.attempts) === i + 1,
      `wait=${wait.toFixed(2)} attempts=${row.attempts} status=${row.status} last_status=${row.last_status}`,
    );
    check(`attempt ${i + 1}: last_error keeps what the endpoint said`, String(row.last_error || "").includes("nope"), String(row.last_error));
    seenStatus.push(row.status);

    if (i < expected.length - 1) {
      // Pretend the wait elapsed: the same row comes round again.
      await pg.query(`update webhook_deliveries set next_attempt_at = now() where event_id = 'ladder'`);
      const stillDue = await db.query(OUTBOX_DUE, [3]);
      check(`after attempt ${i + 1}: the row is due again once its wait is over`, stillDue.length === 1);
    }
  }
  check("the ladder stays pending, then the fifth attempt ends it failed", seenStatus.slice(0, 4).every((s) => s === "pending") && seenStatus[4] === "failed", seenStatus.join(","));

  const due = await db.query(OUTBOX_DUE, [3]);
  check("a failed row is never due again", due.length === 0, JSON.stringify(due));
  const claim = await db.query(OUTBOX_CLAIM, ["ladder"]);
  check("OUTBOX_CLAIM refuses a row that is no longer pending", claim.length === 0);
  const retry = await retryDueWebhooks(ENV, { db, fetch });
  check("the pump skips a failed row entirely", retry.retried === 0 && retry.delivered === 0, JSON.stringify(retry));
  await pg.close();
}

// --- one run spends RETRY_BATCHES × DRAIN_LIMIT --------------------------------------------------
section("batch limit");
{
  const { pg, db } = await fresh();
  const { fetch, calls } = receiver(200);
  for (let i = 1; i <= 7; i++) await insert(pg, { id: `batch-${i}`, next: `now() - interval '${i} minutes'` });
  const result = await retryDueWebhooks(ENV, { db, fetch });
  check("one run spends two batches of three", result.retried === 6 && result.delivered === 6, JSON.stringify(result));
  check("six POSTs, no more", calls.length === 6, `calls=${calls.length}`);
  const left = await db.query(`select event_id from webhook_deliveries where status = 'pending' order by event_id`);
  // batch-1 is the newest due row and the six oldest went first, so it is the one left over.
  check("the newest due row is left for the next run", left.length === 1 && left[0].event_id === "batch-1", JSON.stringify(left));
  await pg.close();
}

// --- ordering, and the not-yet-due skip ----------------------------------------------------------
section("due ordering");
{
  const { pg, db } = await fresh();
  await insert(pg, { id: "due-later", next: `now() - interval '1 minute'` });
  await insert(pg, { id: "due-earlier", next: `now() - interval '3 minutes'` });
  await insert(pg, { id: "due-middle", next: `now() - interval '2 minutes'` });
  await insert(pg, { id: "not-due", next: `now() + interval '10 minutes'` });
  const due = await db.query(OUTBOX_DUE, [10]);
  check(
    "OUTBOX_DUE returns the three due rows, oldest first, and skips the future one",
    due.map((r) => r.event_id).join(",") === "due-earlier,due-middle,due-later",
    due.map((r) => r.event_id).join(","),
  );
  const { fetch, calls } = receiver(200);
  const result = await retryDueWebhooks(ENV, { db, fetch });
  const after = await db.query(`select event_id from webhook_deliveries where status = 'pending' order by event_id`);
  check("the pump delivers only the due rows", result.delivered === 3 && calls.length === 3, JSON.stringify(result));
  check("the future row stays pending", after.length === 1 && after[0].event_id === "not-due", JSON.stringify(after));
  await pg.close();
}

// --- the age prune, end to end -------------------------------------------------------------------
section("age prune");
{
  const { pg, db } = await fresh();
  await insert(pg, { id: "delivered-old", status: "delivered", deliveredAt: "31 days" });
  await insert(pg, { id: "failed-old", status: "failed", next: `now() - interval '31 days'` });
  await insert(pg, { id: "delivered-new", status: "delivered", deliveredAt: "1 day" });
  await insert(pg, { id: "pending-old", next: `now() - interval '90 days'` });
  await insert(pg, { id: "pending-future", next: `now() + interval '1 hour'` });
  await insert(pg, { id: "delivered-edge", status: "delivered", deliveredAt: `${RETENTION_DAYS - 1} days` });

  const { fetch, calls } = receiver(200);
  const result = await retryDueWebhooks(ENV, { db, fetch });
  check("the due pending row is still delivered on the same run", result.delivered === 1 && calls.length === 1, JSON.stringify(result));

  const left = await db.query(`select event_id, status from webhook_deliveries order by event_id`);
  const ids = left.map((r) => r.event_id);
  check(
    "the prune removes delivered and failed rows past retention",
    !ids.includes("delivered-old") && !ids.includes("failed-old"),
    ids.join(","),
  );
  check(
    "the prune keeps recent, edge-of-retention and every pending row",
    ["delivered-edge", "delivered-new", "pending-future", "pending-old"].every((id) => ids.includes(id)),
    ids.join(","),
  );
  check("the prune leaves the log at four rows", left.length === 4, JSON.stringify(ids));
  check("pending-old was delivered, then kept as a recent log row", left.find((r) => r.event_id === "pending-old")?.status === "delivered");

  const idle = await retryDueWebhooks(ENV, { db, fetch });
  check("an idle run trims nothing and delivers nothing", idle.retried === 0 && idle.delivered === 0, JSON.stringify(idle));
  const after = await db.query(`select count(*)::int as n from webhook_deliveries`);
  check("the row count is stable across runs", Number(after[0].n) === 4, JSON.stringify(after));
  await pg.close();
}

// --- the prune statement on its own --------------------------------------------------------------
section("prune statement");
{
  const { pg, db } = await fresh();
  await insert(pg, { id: "keep-pending", next: `now() + interval '1 day'` });
  await insert(pg, { id: "drop-failed", status: "failed", next: `now() - interval '40 days'` });
  await insert(pg, { id: "keep-delivered", status: "delivered", deliveredAt: "0 minutes" });
  const removed = await db.query(OUTBOX_PRUNE, [RETENTION_DAYS]);
  check(
    "OUTBOX_PRUNE returns exactly the row it deleted, and only finished ones",
    removed.length === 1 && removed[0].event_id === "drop-failed",
    JSON.stringify(removed),
  );
  await pg.close();
}

// --- the trim with delivery switched off ---------------------------------------------------------
section("trim with delivery off");
{
  const { pg, db } = await fresh();
  await insert(pg, { id: "delivered-old", status: "delivered", deliveredAt: "40 days" });
  await insert(pg, { id: "failed-old", status: "failed", next: `now() - interval '40 days'` });
  await insert(pg, { id: "delivered-recent", status: "delivered", deliveredAt: "0 minutes" });
  await insert(pg, { id: "queued", next: `now() - interval '1 minute'` });
  const { fetch, calls } = receiver();
  const off = await retryDueWebhooks(OFF, { db, fetch });
  check("delivery switched off still reports webhooks_not_configured", off.ok === false && off.reason === "webhooks_not_configured", JSON.stringify(off));
  check("delivery switched off POSTs nothing", calls.length === 0, `calls=${calls.length}`);
  const left = await db.query(`select event_id, status from webhook_deliveries order by event_id`);
  check(
    "delivery switched off still prunes the old log and keeps the queue",
    JSON.stringify(left.map((r) => `${r.event_id}:${r.status}`)) === JSON.stringify(["delivered-recent:delivered", "queued:pending"]),
    JSON.stringify(left),
  );
  await pg.close();
}

// --- the count cap --------------------------------------------------------------------------------
section("count cap");
{
  const { pg, db } = await fresh();
  // `cap-00001` is the newest (one second ago), `cap-01005` the oldest.
  await pg.query(
    `insert into webhook_deliveries (event_id, event_type, payload, status, attempts, next_attempt_at, delivered_at)
     select 'cap-' || lpad(g::text, 5, '0'), 'order.paid', '{"reference":"cap"}'::jsonb, 'delivered', 1, now(), now() - (g || ' seconds')::interval
       from generate_series(1, $1::int) g`,
    [RETENTION_ROWS + 5],
  );
  await insert(pg, { id: "cap-pending", next: `now() + interval '1 day'` });

  const { fetch, calls } = receiver();
  const off = await retryDueWebhooks(OFF, { db, fetch });
  check("the count cap runs while delivery is off", off.ok === false && off.reason === "webhooks_not_configured", JSON.stringify(off));
  check("the count cap POSTs nothing", calls.length === 0, `calls=${calls.length}`);

  const [count] = await db.query(`select count(*)::int as n from webhook_deliveries where status <> 'pending'`);
  check("the count cap keeps exactly RETENTION_ROWS finished rows", Number(count.n) === RETENTION_ROWS, `n=${count.n}`);
  const [newest] = await db.query(`select count(*)::int as n from webhook_deliveries where event_id = 'cap-00001'`);
  check("the count cap keeps the newest row", Number(newest.n) === 1, JSON.stringify(newest));
  const [dropped] = await db.query(
    `select count(*)::int as n from webhook_deliveries where event_id in ('cap-01001', 'cap-01005')`,
  );
  check("the count cap drops the rows past it, oldest first", Number(dropped.n) === 0, JSON.stringify(dropped));
  const [pending] = await db.query(`select status from webhook_deliveries where event_id = 'cap-pending'`);
  check("the count cap neither counts nor touches a pending row", pending?.status === "pending", JSON.stringify(pending));

  // A second run over an at-cap log must remove nothing: the statement is a no-op, not a drift.
  const again = await retryDueWebhooks(OFF, { db, fetch });
  const [stable] = await db.query(`select count(*)::int as n from webhook_deliveries where status <> 'pending'`);
  check("a rerun at the cap changes nothing", again.ok === false && Number(stable.n) === RETENTION_ROWS, `n=${stable.n}`);
  const removed = await db.query(OUTBOX_CAP, [RETENTION_ROWS]);
  check("OUTBOX_CAP's offset returns no rows when the log is exactly at the cap", removed.length === 0, JSON.stringify(removed));
  await pg.close();
}

if (failed) {
  console.log(`\n${failed} of ${checks} checks FAILED`);
  process.exitCode = 1;
} else {
  console.log(`\nall ${checks} checks passed against Postgres (PGlite)`);
}
