# JAY STEEL JEWELRY

Jacksonville, FL. Live: https://jaysteeljewelry.github.io — flagship site rebuilt from scratch (Dec 21 2026) in the "Graphite & Gilt" identity: landing page at `/` (the old `/links/` link-in-bio content, moved to the root), a hideable collection lookbook, the market hub with an honest off-season archive, calendar capture, privacy and accessibility, Studio (`/admin/`) and The Circuit. Pages can be unpublished or hidden from the menu in Studio; the old `/links/` page and the old home FAQ/contact/signup are gone. The online shop stays offline (`/shop/` shows "coming soon"); the existing secure backend is untouched. Product brief: [`docs/PRODUCT.md`](docs/PRODUCT.md).

## The pages

Every public page is rendered from a committed template in `server/content/templates/` plus `data/*.json`; Studio never edits template structure. Pages can be unpublished from Studio (`/admin/` → Pages → Visibility): unpublishing deletes the public file (its URL returns 404), removes it from the sitemap, and strips every menu, top-bar, footer and button link to it; the template stays so publishing it again restores the page.

- `server/content/templates/index.html` → `index.html`, `assets/landing.css`, `assets/landing.js`, `assets/share.js` — the landing page at `/` (the old `/links/` content, moved to the root; `/links/` no longer exists): brand mark, link tiles (Instagram, Collection and Markets while those pages are published), social icon grid, "Find us at" calendar with the season subscription, share row and email footer. The retired home page (hero, FAQ, contact form, signup, latest post card) is no longer public; `assets/home.js` and `assets/flagship.css` remain in the repo but no page loads them.
- `server/content/templates/collection/index.html` → `collection/index.html`, `data/collection.json`, `assets/catalog.js`, `assets/reels.js` — the six-piece lookbook. **Unpublished by default** (`published: false`, `menu: false`): `collection/index.html` is absent until published in Studio. `data/collection.json` is the source of truth (no prices, no SKUs, `forSaleOnline: false`); every piece has a 4:5 muted web reel and poster in `media/reels/web/`. All cards are static HTML and visible without JavaScript; `catalog.js` adds category filters. Reels never autoplay (`reels.js` plays only in view, never under reduced-motion or Save-Data, and pauses when the tab hides). Per-piece questions go through a pre-filled `mailto:`; "See it in person" only appears while `/markets/` is published. Nothing takes a payment.
- `server/content/templates/markets/index.html` → `markets/index.html`, `assets/markets.js` — the market hub: next stop or off-season panel, every date ahead, the complete season archive (venue + city only), calendar subscription, and a signup (`data-source="markets"`). `seasonView()` separates `pickEvents` (ahead) from `pickPast` (behind) using the shared rules.
- `server/content/templates/privacy/index.html` → `privacy/index.html` — plain-English privacy and accessibility: what is collected, how it is used, cookies/tracking (none), WCAG 2.2 AA commitment, and a one-tap unsubscribe `mailto:`.
- `server/content/templates/shop/index.html` → `shop/index.html` — coming-soon page, `noindex`, no scripts beyond the menu. The bag and browser-priced PayPal checkout were deleted (see Security). No public page links here.
- `server/content/templates/404.html` → `404.html` — the 404 page.
- `server/content/templates/circuit/index.html` → `circuit/index.html` — The Circuit app shell (its header links to Collection and Markets only while those pages are published).
- `assets/steel.css` — the shared layer: Graphite & Gilt tokens, Cormorant + Montserrat `@font-face`, buttons, top bar, the full-screen menu and the top-bar theme toggle. Every page aliases these tokens; a colour changes in one place.
- `assets/steel-nav.js` — the full-screen menu (editorial numbered rows from the `menu` loop, focus trap, Esc closes, `aria-expanded` in sync) and the dark/light toggle injected into `.sbar__tools` before the burger. There is no theme control inside the menu any more.
- `assets/events-core.js` — **the** market rules (approval gate, never Hyatt Place, never Park Street, venue + city only, never a street address). Shared by the landing page, `/markets/`, `/circuit/` and `/season.ics`; `LINKS_PAGE` is `https://jaysteeljewelry.github.io/`. `pickEvents` returns what is still ahead; `pickPast` returns the season behind, newest first, with the same exclusions and end-time boundary. It also builds the schema.org `Event` for the stop each page shows (`eventSchema`), from that same record.
- `assets/subscribe.js` — the email signup on `/markets/`. Posts one address to this site's own `/api/subscribe` (no third-party form, no tracking), tagging the page via `data-source`; on a host that serves files but runs no code (GitHub Pages) it hands the address to the visitor's mail app instead of pretending it was saved.
- `sitemap.xml`, `robots.txt` — the indexable pages that are currently published, with robots pointing at the sitemap. `/shop/` is `noindex`, `/jaysteel-hq/` and `/jaysteel-market-logistics-app/` are not listed, and `/links/` is gone. `scripts/sitemap.mjs` writes it from `data/events.json`, `data/latest_post.json`, `data/collection.json` and `data/content.json`: `/collection/` is dated from `data/collection.json` `updated`, `/markets/`, `/circuit/` and `/` from the feed's `updated` day, `/privacy/` carries no `<lastmod>`, and any page set to unpublished in Studio is left out. `npm run sitemap` rewrites it, `npm run check:sitemap` fails when it is behind, and `npm run sync:events` writes it beside the feed and calendar.
- `assets/theme-init.js` + `assets/steel-nav.js` — theme applied before first paint; the top-bar toggle flips dark ↔ light and saves it in `localStorage` `jsj-theme` (the init script still honours match-phone).
- `season.ics` — the whole public season as one calendar subscription, linked from the landing page and `/markets/`. Built by `scripts/season-ics.mjs` from the same `assets/events-core.js` rules as the pages (approval gate, venue + city only, no street address) and rewritten by `npm run sync:events`; `test/events-data.test.mjs` byte-compares it against a fresh build, so it cannot drift from the feed. Each event links to `https://jaysteeljewelry.github.io/`, never back to the calendar file a subscriber already has, and carries a display reminder at 19:00 the evening before.
- `data/latest_post.json` (optional image under `assets/latest/`) — written by Tab's latest-post updater or edited in Studio. The landing page shows the link tiles, not a post card, so nothing there is public right now; a missing file is fine, and `npm run check:freshness` still ages the stored post's date.
- `scripts/sync_inventory.py` + `.github/workflows/shop-sync.yml` — POS → `shop/products.json`, still running for a future reopening.
- `scripts/asset-versions.mjs` — every `?v=` in the pages and templates (and the Circuit's precache list and cache name) is the content hash of the file it names, so a rewrite is a cache key that changes exactly when the bytes do. `npm run version:assets` writes them, `npm run check:assets` fails when one is stale, and `test.yml` runs the check.

## Studio — the admin at `/admin/`

Studio is the content backend for the whole site. It is plain HTML/CSS/JS in `admin/` plus zero-dependency handlers under `server/admin/` and `server/api/admin/`, exposed on the same `/api/admin/*` routes as the shop API (Vercel `api/admin/*.mjs`, Netlify `netlify/functions/admin-*.mjs`, or `node server/dev.mjs`). GitHub Pages cannot run it: `/admin/` there shows a short "not available on this host" note.

**What can be edited** (structure lives in `server/content/templates/`; every public page is rendered from those templates plus `data/content.json`, `<!--ed:…-->` / `<!--ed-loop:…-->` / `<!--ed-if:pub:key-->` regions):

- **Pages** — per page: **Visibility** (Published, Show in menu), meta title/description (and the og/twitter tags that mirror them) and the copy groups that page has (landing brand line, link labels, follow heading, calendar wording, share wording, perks; collection, markets, privacy, shop and 404 text). Home and the 404 page must stay published; Show in menu exists only for Collection, Markets and The Circuit and is disabled while a page is unpublished. Unpublishing deletes the public file (its URL returns 404) and hides every menu, top-bar, footer and button link to it; publishing again restores the page. Text fields accept `**bold**`, `*italic*` and `[label](/path)` links (escaped first; only `/`, `#`, `mailto:` and `https://` hrefs survive).
- **Collection** — pieces, order, featured flag, copy, care note, details list. Posters (JPG) and reels (MP4) upload to `/media/reels/web/<piece-id>.jpg|.mp4`; publishing refuses a piece whose files are not in the repo yet.
- **Market season** — add/edit/delete stops, status, paid, and the allowlist ("Approved"). A stop shows only when the shared `events-core` rules allow it — venue + city only, never Hyatt Place or Park Street. Publishing stamps `"managedBy": "studio"`: after that `npm run sync:events` skips the upstream feed (use `--force` to overwrite) and `check:freshness` treats the feed as Studio-managed instead of telling you to run a sync that would clobber your edits.
- **Latest post** — on/off toggle, platform, permalink, date, caption and an optional image under `/assets/latest/`. Stored for later: no public page shows a post card right now.
- **Site & socials** — contact email (updates every `mailto:`, displayed address, contact form and footer in one publish), footer blurb/small print, signup privacy note, calendar heading/lede, and each social link's URL plus footer / landing-page visibility (the landing tick draws an icon tile on `/`).

**How publishing works.** Drafts live only in the open browser tab until **Publish changes** is pressed (the browser warns before leaving with unsaved edits). The server validates every draft (brand rules — no "handmade", "wholesale", "square", Hyatt Place or Park Street; no phone links/numbers or home addresses; no price/SKU/cart fields; shape, lengths, event feed via `events-core.validateEvents`), renders the 7 pages from `server/content/templates/` plus `data/content.json`, `data/collection.json`, `data/events.json`, `data/approved_events.json`, `data/latest_post.json`, `season.ics` and `sitemap.xml`, and writes **only the files whose bytes changed**. An unpublished page renders to `null`: the local store deletes the public file (and its empty folder) and the GitHub store sends a tree entry with `sha: null`, so its address 404s and the response lists it in `removed`. sitemap.xml omits unpublished pages. On Vercel/Netlify it commits them to `GITHUB_CONTENT_BRANCH` in **one atomic commit** through the GitHub Git Data API (never force-pushes; a moved branch returns `409 publish_conflict`). Locally (`server/dev.mjs`) it rewrites the working tree instead, so no GitHub token is needed. `events.updated` only moves to today (Eastern) when rows actually change, and `data/approved_events.json` is only rewritten when the allowlist changes. Committed pages must equal `renderSite()` of the committed data — `test/admin.test.mjs` is the drift guard.

**Auth and CSRF.** One password, hashed with scrypt (`ADMIN_PASSWORD_HASH`), verified in constant time; login is throttled per IP (6 failures per 10 minutes). A successful login sets `jsj_admin`, an HMAC-SHA256 signed (8 h) `HttpOnly; SameSite=Strict; Secure` cookie keyed by `ADMIN_SESSION_SECRET`. Every `/api/admin/*` route requires the cookie plus the `x-jsj-admin: 1` header and same-origin `Origin`, so a cross-site form cannot trigger a publish or upload. Uploads are capped at 2.5 MB decoded and checked by magic bytes (MP4/JPG for pieces, JPG/PNG/WebP for the latest post); slugs are restricted to `[a-z0-9-]`. The admin page carries its own strict CSP (`script-src 'self'; style-src 'self'`, no inline script/style, `frame-ancestors 'none'`, `form-action 'none'`), `noindex`, and `robots.txt` disallows `/admin/`.

**Set it up locally** (the dev server reads `.env.local`, which is git-ignored):

```bash
npm run admin:password -- "a long unique passphrase"   # prints ADMIN_PASSWORD_HASH=scrypt$...
# create .env.local with:
#   ADMIN_PASSWORD_HASH=scrypt$...
#   ADMIN_SESSION_SECRET=$(openssl rand -base64 32)
npm start          # open http://localhost:8787/admin/
```

In local dev Studio always writes this working tree (`ADMIN_LOCAL_ROOT`); publish, then commit and push yourself as usual. An empty password hash closes every `/api/admin/*` route with `503 admin_not_configured`.

**Set it up on Vercel/Netlify** (Settings → Environment Variables): `ADMIN_PASSWORD_HASH`, `ADMIN_SESSION_SECRET`, and a fine-grained GitHub token `GITHUB_CONTENT_TOKEN` with **Contents: read and write** on the site repo. Optional `GITHUB_CONTENT_REPO` (default `JaySteelJewelry/jaysteeljewelry.github.io`) and `GITHUB_CONTENT_BRANCH` (default `main`). Without the token (and without `ADMIN_LOCAL_ROOT`) Studio still logs in and shows content, but publishing and uploads answer `503 admin_storage_not_configured`. Media uploads commit their file on their own before the publish that points at it.

## The Circuit — the market app

`/circuit/` is a **product, not a page**: an installable app that answers "where is JAY STEEL this weekend, and how long until then?". It is deliberately a different thing from the site — warm paper, black ink, ticket stubs, oversized numerals — and a different kind of software: stateful, offline-capable, installable.

- **Live countdown** to the next confirmed stop, recomputed every 30 s in Eastern wall-clock time.
- **The season** as ticket stubs with calendar download, directions, save and share on each stop.
- **Off-season, honestly labelled** — when no public dates are ahead, the hero says the season has wrapped, shows how many public stops are in the books, links to `/markets/#notify` and `/collection/` while those pages are published, and lists up to six recent stops as archive stubs. The "Bring it with you" form is disabled until a new date is confirmed.
- **My season** — a shortlist kept in `localStorage` on the phone, no account, no server.
- **Bring it with you** — pick a piece (read from `/data/collection.json`, the same six-piece source as the lookbook) and a stop, and the app composes an email request. No checkout, nothing stored.
- **Offline, honestly labelled** — `circuit/sw.js` pre-caches the shell and keeps market data network-first with the last good copy as fallback. The worker tags a cache answer with `X-Season-Source: cache`, and only a real network response may say "Season synced"; otherwise the footer reads "Showing the copy saved 7:36 AM". `navigator.onLine` is not used for this — it is true with wifi up and the feed down.
- **The feed is validated before it is trusted, on every page** — the landing page, `/markets/` and the Circuit app all call `usableEvents()` in `assets/events-core.js` before they pick an event, so a hand-edit typo cannot reach the public site through whichever page is cached. It drops and reports the entries that would make the countdown lie: `2026-02-30` (which passes a shape check), a reversed `endDate`, an `end` before `start`, a duplicate or missing id, a `paid` that isn't a boolean. `npm run check:events [file-or-url]` runs the same validator over the vendored feed and exits non-zero on any problem.
- **Same rules as the site** — it imports `assets/events-core.js`, so the approval gate, the Hyatt/Park Street exclusions and "venue + city only" hold here too. No street address appears in the app, its maps links or its email.
- Tests: `test/circuit.test.mjs` covers the countdown maths, the privacy rules, the freshness wording, the manifest, the service worker and the strict-CSP shell; `test/events-data.test.mjs` covers the feed validator.

## Stack and hosting

**Language: plain HTML + CSS + JavaScript (ESM) on Node 22+, no build step.** React was considered and rejected: a handful of static pages plus a handful of serverless routes do not need a component tree, and a bundler would put a build between a one-line copy change and the live site. It has no runtime dependencies at all: outbound webhooks are signed with `node:crypto` in `server/webhooks.mjs`, so a checkout that runs the API has nothing to install and the static pages still need no build. The one dev-only package is PGlite, and only for `npm run check:outbox`: `npm ci` installs it, and nothing it installs ships or runs in the API.

**Hosting: Vercel, Hobby plan.** This repo is a personal, non-commercial project, so Vercel's free Hobby tier applies in full: the static site, Node functions at `/api/*`, real HTTP headers, preview deployments and instant rollback, all deployed from GitHub on push.

| Host | Free tier | Verdict |
| --- | --- | --- |
| Vercel | Hobby: personal & non-commercial | **Chosen.** Static hosting + Node functions + real headers + previews in one deploy. |
| Netlify | yes, commercial use allowed | Config kept (`netlify.toml`, `netlify/functions`). Use it if this ever turns commercial, or as a second target. |
| GitHub Pages | yes | Still serves the same static files from `main`; no functions, no headers. |
| Neon | yes | **Chosen for data.** Serverless Postgres, free tier, queried over HTTPS. |
| GitLab | yes | No advantage: source, CI and the Pages site are already on GitHub. |

One condition worth writing down: Hobby is licensed for personal, non-commercial use. If this ever becomes a commercial storefront, that tier no longer applies — move to Vercel Pro (`vercel.json` keeps working) or switch to the Netlify config, which is already committed and tested by the same handlers.

The site stays portable either way: the CSP ships as a `<meta>` tag (so GitHub Pages is safe), `vercel.json` sends it as a real header with HSTS, `nosniff` and `frame-ancestors 'none'`, and `netlify.toml` does the same for Netlify.

### Deploying to Vercel (free)

1. **vercel.com/new** → import this GitHub repo.
2. Framework preset: **Other**. Build command: **none**. Output directory: **`.`** (already in `vercel.json`).
3. Add the environment variables below under **Settings → Environment Variables** (Production and Preview).
4. Deploy. `api/products.mjs`, `api/orders.mjs` and `api/capture.mjs` become `/api/*` automatically.

Locally, `vercel dev` reproduces that environment; `npm start` runs the same handlers with no Vercel account at all.

GitHub Pages keeps working exactly as before; point the domain at whichever host you prefer.

## The shop API

The static site cannot price an order, which is why the old checkout was removed: it built the PayPal total in the browser from a file the visitor can edit. The API fixes that by owning the prices.

| Route | What it does |
| --- | --- |
| `GET /api/products` | Public products from Postgres (display only). |
| `POST /api/orders` | Body `{ items: [{ sku, qty }], clientKey }` — `clientKey` is optional, but a cart should send one. Re-reads every price from the database, computes the total in integer cents, creates the PayPal order server-side, records it. Returns `{ id, reference, totalCents }`. The same `clientKey` again returns the same order (`200`, `replayed: true`) instead of creating a second one: it is the order reference, the PayPal `paypal-request-id` and the `order.created` idempotency key, so a double tap is safe. |
| `POST /api/capture` | Body `{ orderID }`. Captures the approved PayPal order. Refuses a capture PayPal did not complete (anything but `COMPLETED`: `409 capture_not_completed`, nothing marked paid), refuses a retry of a capture that is still `PENDING` (`409`, `pending: true` — PayPal refuses a second capture; the webhook below settles it), refuses an amount that differs from the recorded total, then marks it paid and decrements stock once. |
| `POST /api/paypal-webhook` | Called by PayPal, not by a browser. Signature-checked `PAYMENT.CAPTURE.*` events: a capture that completes after being `PENDING` marks the order paid, through the same path and the same `order.paid` idempotency key as a live capture. A capture PayPal reports `REFUNDED` or `REVERSED` flips a paid order to `refunded` once PayPal reports the refund `COMPLETED` and it covers the whole total, so it stops counting as a sale; a pending or partial refund leaves it paid, and a `COMPLETED` delivered after the refund cannot mark it paid again. |
| `GET`/`POST /api/webhook-retry` | Called by the host's scheduler, not by a browser. Drains the pending webhook deliveries whose backoff has elapsed, so a failed `order.paid` is retried without waiting for the next signup. Requires `Authorization: Bearer $CRON_SECRET` (`401` without it, `503` while it is unset) and answers `{ ok, retried, delivered }`. |
| `POST /api/subscribe` | Body `{ email }`. Stores one lowercased address in `subscribers`, once; a repeat is a no-op and the answer is the same either way, so the route cannot be used to test membership. Cross-origin posts, non-JSON bodies and junk addresses are refused. |

Rules enforced in `server/pricing.mjs`: integer cents only; unknown/inactive/out-of-stock items refused; ≤10 of one piece and ≤25 lines; mixed currencies refused; anything the browser says about price, name or total is ignored. `server/http.mjs` rejects cross-origin posts, non-JSON bodies and bodies over 8 KB.

Handlers speak standard `Request`/`Response`. `api/*.mjs` bridges them to Vercel's Node runtime (`server/vercel-adapter.mjs`), `netlify/functions/*` re-exports them for Netlify's v2 functions, and `node server/dev.mjs` runs them locally — one implementation, three hosts.

### Environment variables

| Name | Where | What |
| --- | --- | --- |
| `DATABASE_URL` | server only | Neon Postgres connection string (never in the repo). |
| `PAYPAL_CLIENT_ID` / `PAYPAL_CLIENT_SECRET` | server only | PayPal REST app credentials. |
| `PAYPAL_ENV` | server only | `sandbox` (default) or `live`. |
| `PAYPAL_WEBHOOK_ID` | server only | The id of the PayPal webhook pointing at `/api/paypal-webhook`. Empty closes that route (503) rather than trusting an unsigned body. |
| `SITE_ORIGIN` | server only | e.g. `https://your-project.vercel.app` — the only origin allowed to post orders. |
| `WEBHOOK_URL` | server only | Where the outbound events are POSTed. Empty keeps every webhook silent. |
| `WEBHOOK_SECRET` | server only | The signing secret the receiver verifies with (`openssl rand -base64 24`, optional `whsec_` prefix). |
| `CRON_SECRET` | server only | The bearer token `/api/webhook-retry` requires (`openssl rand -hex 32`). Empty closes that route (503). Vercel Cron sends it automatically once it is set. |
| `ADMIN_PASSWORD_HASH` | server only | Studio password hash from `npm run admin:password -- "…"`. Empty closes `/api/admin/*` (503). |
| `ADMIN_SESSION_SECRET` | server only | Signs the `jsj_admin` session cookie (`openssl rand -base64 32`). |
| `GITHUB_CONTENT_TOKEN` | server only | Fine-grained GitHub token (Contents: read and write) Studio uses to commit published pages and uploads. Empty, with no `ADMIN_LOCAL_ROOT`, closes publishing (503). |
| `GITHUB_CONTENT_REPO` / `GITHUB_CONTENT_BRANCH` | server only | Optional target repo and branch (defaults: this repo, `main`). |
| `ADMIN_LOCAL_ROOT` | local only | Set automatically by `node server/dev.mjs` to the repo root so Studio edits the working tree instead of GitHub. |

`.env.example` lists the webhook names with empty values; copy it to a git-ignored `.env.local` (or set them in the host's dashboard) and never commit a filled-in copy.

Until `DATABASE_URL` and the PayPal pair are set, every shop route answers **503 `shop_not_open`** and the shop stays the coming-soon page. That is the current state, by design. `/api/subscribe` follows the same rule, answering **503 `signup_not_open`**: the home page then finishes the signup through the visitor's mail app, so an address is never silently dropped.

### Webhooks — signed deliveries from our own outbox

The site's key events are written to `webhook_deliveries` (table in `db/schema.sql`, code in
`server/webhooks.mjs`) and POSTed to `WEBHOOK_URL`, signed to the **Standard Webhooks** spec:
`webhook-id`, `webhook-timestamp`, and `webhook-signature: v1,<base64 HMAC-SHA256 of
"id.timestamp.body">`. Postgres is the queue, so an endpoint that is down for an hour still gets the
event; a `fetch()` fired from inside the handler would have lost it. The row keeps the attempt count,
the next try and what the endpoint answered, so the table doubles as the delivery log. The body is
`{ type, data }`, because one endpoint receives all three events; the type is in `webhook-event-type`
too.

| Event | When | `data` |
| --- | --- | --- |
| `subscriber.created` | `POST /api/subscribe` inserts an address it did not already have | `{ email, source, subscribedAt }` |
| `order.created` | `POST /api/orders` recorded the order | `{ reference, totalCents, currency, items: [{ sku, qty, unitCents }] }` |
| `order.paid` | `POST /api/capture` or the inbound PayPal webhook marked the order paid and decremented stock | `{ reference, totalCents, status }` |

An event is identified by its own key — a signup's address hash, an order's reference — and that key
is the table's primary key, so a retried request cannot deliver the same event twice: a key already
`delivered` answers `already_delivered` and sends nothing. Retries are safe in both directions: a
capture that is retried after it already went through queues `order.paid` again under the same key, so
an event whose first attempt never reached the endpoint is recovered, and one that did is collapsed
instead of announced twice.

Sending is best-effort by design: a queue or delivery error is logged and the visitor's request still
succeeds, because the subscriber is stored and the money is captured either way. A failed delivery
stays `pending` with a backoff (30s, 2m, 10m, 1h, 6h) and is retried by the next event — but a quiet
shop may have no next event for days, so a scheduler also pumps the queue. `GET`/`POST
/api/webhook-retry` drains what is due and answers `{ ok, retried, delivered }`; Netlify's scheduled
function (`netlify/functions/webhook-retry.mjs`) runs the pump every 15 minutes, and `vercel.json`
wires a Vercel Cron at 03:00 UTC because Hobby allows no schedule more frequent than daily. Any other
scheduler works too: call the route with `Authorization: Bearer $CRON_SECRET`. After five attempts a
row is marked `failed` and given up on. Only the request that actually moves the order to `paid`
decrements stock, and both happen in one statement, so a stock write that fails rolls the paid mark back
and leaves the order for a retry rather than paid and never taken off the shelf.

That run also trims the log: delivered and failed rows older than `RETENTION_DAYS` (30) are deleted, and
only the newest `RETENTION_ROWS` (1000) finished rows are kept — thirty days is no ceiling for a shop that
sends thousands of events. Pending rows are the queue and are neither counted nor touched. The trim needs
a database, not a receiver, so it runs on every scheduled run even with `WEBHOOK_URL` and
`WEBHOOK_SECRET` unset: switching delivery off pauses sending without freezing the log.

Point `WEBHOOK_URL` at any https receiver (http is allowed only for localhost) and give it the same
`WEBHOOK_SECRET`. Verify `webhook-signature` with that secret — `new Webhook(secret).verify(payload,
headers)` from any Standard Webhooks library works unchanged, or ten lines of HMAC — never by trusting
the body. There is no dashboard and no account to administer; `openssl rand -base64 24` is the whole
setup.

`test/webhooks.test.mjs` covers the wiring with a fake table and a fake receiver — no network involved,
and the signature is checked with an independent HMAC. `test/webhook-retry.test.mjs` covers the pump
and the bearer check on its route. Both outboxes are fakes, so neither can see SQL that Postgres would
reject: `scripts/verify-outbox-sql.mjs` (`npm run check:outbox`, a `test.yml` step) applies
`db/schema.sql` to a real Postgres in WebAssembly and runs the same statements — queue, claim, backoff
ladder, age prune, count cap — with their parameters, so a drifted statement fails the build.

### PayPal talks back — the inbound capture webhook

`POST /api/paypal-webhook` is the one route that receives instead of sends. A capture PayPal answers
with `PENDING` (an eCheck, a payment under review) is money that has not arrived, so `/api/capture`
refuses it — and PayPal refuses a second capture of the same order, so a buyer's retry cannot help. When
PayPal later completes that capture it delivers `PAYMENT.CAPTURE.COMPLETED`, and this route settles the
order through the same path a live capture uses (`server/settlement.mjs`): the paid transition and the
stock move are one statement won once, `order.paid` is queued under `order-paid-<id>`, and a failed
write leaves the order unpaid so PayPal's redelivery settles it — so a delivery PayPal repeats changes
nothing.

The body is authenticated, never trusted. The `PAYPAL-TRANSMISSION-*` headers and the parsed event are
checked against PayPal's `/v1/notifications/verify-webhook-signature` with `PAYPAL_WEBHOOK_ID`;
anything that is not an explicit `SUCCESS` gets `401` and touches no order. `PAYMENT.CAPTURE.DENIED`
records the refusal and leaves the order retryable, `PAYMENT.CAPTURE.REFUNDED` and
`PAYMENT.CAPTURE.REVERSED` flip a paid order to `refunded` once PayPal reports the refund `COMPLETED`
and it covers the whole total (`seller_payable_breakdown.total_refunded_amount` when PayPal sends it,
so two half refunds void the order on the second) — one statement guarded on `status = 'paid'`, so a
redelivery changes nothing — and leave stock alone, because a refund does not prove the piece is back
on the shelf. A refund PayPal has not completed (`PENDING`, `FAILED`, `CANCELLED` — its money has not
gone back yet), a partial refund, or a refund whose amount cannot be read, leaves the order paid; the
paid path refuses a `refunded` row, so a `COMPLETED` that arrives after the refund cannot put the sale
back. Money for the wrong amount is marked `amount_mismatch` for a human instead of shipping, and an
unknown order or any
other event type is acknowledged with `200` so PayPal stops repeating it. With no `PAYPAL_WEBHOOK_ID`, the route answers
`503` rather than accepting an unverified body.

`test/paypal-webhook.test.mjs` covers the guards with a fake verifier and a fake outbound sender.

### Reopening the shop — the go-live checklist

1. `psql "$DATABASE_URL" -f db/schema.sql` — create `products`, `orders`, `order_items` and `subscribers`.
2. Put real prices in the table: `node db/seed.mjs --file products.json` (or `--print` first to inspect the rows). Prices are converted to integer cents once, at import.
3. Set the environment variables above on the host.
4. In the PayPal dashboard, add a webhook at `https://<your-domain>/api/paypal-webhook` subscribed to `PAYMENT.CAPTURE.COMPLETED`, `PAYMENT.CAPTURE.DENIED`, `PAYMENT.CAPTURE.REFUNDED` and `PAYMENT.CAPTURE.REVERSED`, and set its id as `PAYPAL_WEBHOOK_ID`. Without it, a `PENDING` capture (an eCheck) never becomes paid.
5. Build the storefront UI: read `/api/products`, then on "Checkout" call `POST /api/orders` with a `clientKey` minted once per cart (`crypto.randomUUID()`) and hand the returned `id` to the PayPal JS SDK (`createOrder: () => fetch("/api/orders", …)` — the guard test allows exactly that), then `POST /api/capture` on approval.
6. Flip `/shop/` from the coming-soon page to the storefront and update `test/shop.test.mjs` (it intentionally fails if a page builds a PayPal order in the browser).

## Automation

Every workflow is pinned to commit SHAs, and `test/security.test.mjs` fails the build if one is not.

| Workflow | When | What |
| --- | --- | --- |
| `test.yml` | every push to `main`, every PR | `node --test test/*.test.mjs` + `npm run check:events`, `check:assets`, `check:sitemap` and `check:outbox` (the outbox SQL against Postgres in WebAssembly). GitHub Pages publishes `main` directly, so this is the gate. |
| `feed-sync.yml` | daily, and on demand | `npm run sync:events`: pull the season feed, validate it, project it, rewrite `season.ics` and `sitemap.xml`, commit only when clean. Skips a feed edited in Studio (`managedBy: "studio"`) unless run with `--force`. |
| `freshness.yml` | every push to `main`, daily, and on demand | `npm run check:freshness`: is what the site shows still current? Warns once the feed or `season.ics` reaches 14 days without an update, compares the shipped feed with upstream and fails when it lags (the daily sync stopped landing), fails when the calendar disagrees with the feed (different stop count, or an older `DTSTAMP`), warns while the season is running out (only one public stop ahead, or the last one inside the 14-day window), fails when the season has run out of dates, and ages the home page's latest post on the same thresholds. Runs half an hour after the feed sync. |
| `smoke.yml` | every push to `main`, daily, and on demand | `node scripts/smoke.mjs`: asks the live origin, not the repo — checks that the landing page, `/404.html` and every page in the live `sitemap.xml` answer 200 (pages unpublished in Studio leave the sitemap and are not demanded), `/links/` is a 404, sitemap `<loc>`s stay on the canonical `https://jaysteeljewelry.github.io` origin while `SMOKE_ORIGIN` can point the checks at another host, the feed parses with `city` and no `address`, `season.ics` is a calendar with stops and no street, every `?v=` asset the home page asks for exists, a missing path is a 404, the live home page is on the published commit's asset version, and the live `season.ics` lists exactly the stops the live feed does, links each one to the landing page `/` and carries a reminder for each. Triggered by the push itself (not by GitHub's internal Pages workflow name) and retries for ~2 min while Pages publishes. It also ages the live feed and calendar and warns (annotated on the run) when either is older than two weeks. |
| `shop-sync.yml` | every 30 min | POS → `shop/products.json`, skipped until the POS key is set. |

**Nothing hand-maintains a cache key.** `scripts/asset-versions.mjs` writes each `?v=` as the first 8 hex digits of the asset's SHA-1, and the Circuit's cache name as a hash of its shell, so editing a stylesheet and forgetting to bump a number is no longer possible. `npm run check:assets` is a `test.yml` step, and `test/asset-versions.test.mjs` fails on any stale reference. The live smoke now recognises hashed versions (`/assets/…?v=[0-9a-f]{8}`) and still fails when the published page is behind this commit.

**Nothing hand-dates the sitemap either.** A typed `<lastmod>` is a promise nobody renews — the page keeps changing and the date quietly stops, which is how the season read `2026-11-09` for a fortnight while the feed moved on. `scripts/sitemap.mjs` reads each date from the data behind that page (`feedAsOf` / `postAsOf`, the same helpers `check:freshness` uses), so editing the feed or the latest post moves it and nothing else does. A page whose data carries no date gets no `<lastmod>` at all — optional in the protocol, and honest — rather than a remembered one. `npm run sitemap` writes it, `npm run check:sitemap` is a `test.yml` step, and the daily sync rewrites it in the same commit as the feed.

**The feed is served from this repo.** `data/events.json` is a *projection*: only the fields the pages render (id, name, series, kind, status, paid, dates and times, venue, city) plus feed-level `updated`/`timezone` (and `managedBy: "studio"` once the season has been edited in Studio — `npm run sync:events` then leaves the feed alone unless run with `--force`, and `check:freshness` stops comparing it to upstream and just reports its age). Notes, fees, contacts, application state and next steps stay in the logistics repo — `scripts/feed-projection.mjs` is the single list, and `test/events-data.test.mjs` fails if anything else appears. Street addresses don't ship either: the sync turns the upstream `address` into `city` once, so the public file says `"Jacksonville, FL"` and nothing more.

`npm run sync:events` does the same thing by hand (and is what the cron runs), with `EVENTS_SOURCE=<url>` to point at a different upstream. A failed validation writes nothing.

**A stale season is not a broken one, which is why nothing used to notice it.** Every page keeps answering 200, `check:events` keeps saying the rows are well-formed, and `season.ics` stays byte-identical to a fresh build of the same old feed — the site just quietly keeps serving last month's dates, and a paused sync shows up as a calendar that never changes. `npm run check:freshness` (`scripts/freshness.mjs`) ages both shipped files: the feed's `updated` day and the newest `DTSTAMP` in `season.ics`, talking at 14 days and, past 30, failing a shipped feed that lags upstream (`FRESH_WARN_DAYS` / `FRESH_FAIL_DAYS` override both). **An old date alone never fails the run.** The site cannot be fresher than the feed it mirrors, so once the age reaches the warn window the check reads upstream (the same `EVENTS_SOURCE` the sync uses) and compares: a shipped feed that is what upstream has (same `updated` day, same rows) stays green and says the source has not moved; a shipped feed that *lags* upstream means the sync stopped landing, and that fails. It also fails when the calendar disagrees with the feed — a different number of stops, or a `DTSTAMP` older than the feed — and when a feed has run out of dates, so yesterday's markets cannot read as a new season. **It warns before the season runs out, not a month after.** Waiting until the last stop is thirty days past means a month of pages with nothing to show, so the check also looks ahead: when only one public stop is left, or the last one falls inside the 14-day warn window, it warns with the date and how many days are left — on Dec 5, 2026 that was "the season runs out in 8 days: only one public stop is ahead" for Dec 13. The thresholds live in one module, so `scripts/smoke.mjs` warns about the copy actually being served using the same numbers.

The home page's "Latest post" has the same blind spot one file over. `data/latest_post.json` is written by an updater on Tab's box, and whatever is in it renders — a three-week-old post advertising a market that already happened looks exactly as fresh as yesterday's. So the same check ages the post's own `latest.date` against the same 14/30 days. No file at all stays fine (the page falls back to "Follow @JaySteelJewelry"); a file that cannot be parsed fails, because it silently drops a section of the home page.

`node scripts/smoke.mjs` runs the live check locally (`SMOKE_ORIGIN=…` for another host); it is what `smoke.yml` runs after a deploy. `npm run season:ics` rebuilds only the subscription (the sync does both).

## Local development

```bash
npm start          # http://localhost:8787 — the site, /api/* and Studio at /admin/ on one origin
npm test           # node --test test/*.test.mjs (179 tests, no network)
npm ci && npm run check:outbox   # the webhook outbox's SQL against Postgres (PGlite)
npm run check:freshness   # feed, /season.ics and the latest post current? (warn at 14 days, compare to upstream, warn when the season runs out)
node db/seed.mjs --print --file products.json   # inspect seed rows without a database
```

There is nothing to install to run the site or the API: the API has no dependencies. The static pages
still need no build, and with no `WEBHOOK_URL`/`WEBHOOK_SECRET` the webhooks stay silent. `npm ci` is
only for `check:outbox`.

## Security & data handling

- No tracking, no analytics, no cookies, no third-party fonts or CDNs.
- Every page carries a `Content-Security-Policy` meta tag (GitHub Pages cannot send headers); Netlify additionally sends it as a header with HSTS and `frame-ancestors 'none'`.
- No inline script: the share buttons live in `assets/share.js`, the menu in `assets/steel-nav.js`.
- Contact form strips control characters from name/email/subject so a typed name cannot inject mail headers.
- The email signup stores one address (lowercased, with the page it came from) in `subscribers` when this repo is served by its Node API; it pulls no third-party script, sets no cookie, and is not used to send anything automatically. On GitHub Pages the same form finishes through the visitor's own mail client.
- The schema.org `Event` for the next market is generated from the already-filtered public event, so a structured-data crawler sees the same venue + city the page does — never a street address.
- No credentials in the repo: POS keys live in GitHub Actions secrets, server keys in the host's environment, and workflow actions are pinned to commit SHAs.
- The shop never trusts a browser-supplied price; `test/shop-api.test.mjs` asserts that a tampered cart still charges the database price.
- `test/security.test.mjs` enforces the CSP, inline-script, safe-link and pinned-action rules; `test/shop.test.mjs` fails if a page script builds a PayPal order itself.
- Studio (`/admin/`) keeps all of its state server-side behind the password: an scrypt hash in the host's environment, an HMAC-signed `HttpOnly; SameSite=Strict` cookie with an 8 h expiry, per-IP login throttling, a mandatory `x-jsj-admin: 1` header plus same-origin check on every call, strict CSP with no inline script/style, `noindex` and `Disallow: /admin/` in `robots.txt`. Drafts are validated again on the server before rendering; `test/admin.test.mjs` covers auth, CSRF, uploads, validation, atomic GitHub commits (mocked API), local publish and the render drift guard.

## Repo notes

- Served by GitHub Pages from `main` (root). Heads-up: if an app on your phone (e.g. Working Copy) syncs this repo, pull before pushing — an empty sync deletes the site.
- Standing public rules (Dec 21, 2026): never write "handmade" or "wholesale"; no phone number, `tel:`, `sms:` or home address; venue + city only (never Hyatt Place or Park Street); the shop stays closed and no public page links to `/shop/`; every page carries its CSP in `<meta>`; no third-party scripts, fonts, CDNs, trackers or cookies.
