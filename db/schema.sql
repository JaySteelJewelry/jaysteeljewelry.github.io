-- JAY STEEL JEWELRY — shop schema (Neon Postgres).
-- Run once against the database in DATABASE_URL:
--   psql "$DATABASE_URL" -f db/schema.sql
-- Money is stored as integer cents. A price is never stored as a float.

create table if not exists products (
  sku          text primary key,
  name         text        not null,
  price_cents  integer     not null check (price_cents >= 0),
  currency     char(3)     not null default 'USD',
  active       boolean     not null default true,
  stock        integer     check (stock is null or stock >= 0),
  image        text,
  description  text,
  sort_order   integer     not null default 100,
  updated_at   timestamptz not null default now()
);

create table if not exists orders (
  id              uuid        primary key,
  paypal_order_id text        unique not null,
  status          text        not null default 'created'
                              check (status in ('created','paid','amount_mismatch','cancelled','refunded')),
  -- PayPal's own capture status (COMPLETED, PENDING, ...), kept so a recovered `order.paid` event
  -- carries the same status as the original instead of guessing.
  capture_status  text,
  total_cents     integer     not null check (total_cents >= 0),
  currency        char(3)     not null default 'USD',
  created_at      timestamptz not null default now(),
  paid_at         timestamptz
);

create table if not exists order_items (
  order_id         uuid    not null references orders(id) on delete cascade,
  sku              text    not null,
  name             text    not null,
  qty              integer not null check (qty > 0),
  unit_price_cents integer not null check (unit_price_cents >= 0),
  primary key (order_id, sku)
);

create index if not exists orders_status_created_idx on orders (status, created_at desc);
create index if not exists order_items_sku_idx on order_items (sku);

-- The outbound webhook outbox (server/webhooks.mjs). One row per event: `event_id` is the event's own
-- key, so a retried request or a redelivered PayPal event cannot announce the same news twice. The
-- row is the queue (status, attempts, next attempt) and afterwards the delivery log — what was sent,
-- when, and what the endpoint answered. On every scheduled run that has a database, the retry pump
-- (`server/webhooks.mjs`) deletes delivered and failed rows older than RETENTION_DAYS and keeps only
-- the newest RETENTION_ROWS of them — even while webhooks are switched off. Pending rows are the queue
-- and are neither trimmed nor counted.
create table if not exists webhook_deliveries (
  event_id        text        primary key,
  event_type      text        not null,
  payload         jsonb       not null,
  status          text        not null default 'pending'
                              check (status in ('pending','delivered','failed')),
  attempts        integer     not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null default now(),
  last_status     integer,
  last_error      text,
  created_at      timestamptz not null default now(),
  delivered_at    timestamptz
);

-- The retry scan: pending rows whose wait has elapsed.
create index if not exists webhook_deliveries_due_idx
    on webhook_deliveries (next_attempt_at) where status = 'pending';

-- The market-date list behind the home page signup. One row per address, stored lowercased, with the
-- page it came from. Nothing is mailed automatically; this is consent to be contacted, nothing more.
create table if not exists subscribers (
  email      text        primary key check (email like '%_@_%._%'),
  source     text        not null default 'home',
  created_at timestamptz not null default now()
);
