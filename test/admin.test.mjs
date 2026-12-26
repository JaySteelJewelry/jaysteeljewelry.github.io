// node --test test/admin.test.mjs — Studio (the /admin/ content backend).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, cpSync, writeFileSync, rmSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";

import { renderInline, renderPlain, escapeHtml } from "../server/content/inline.mjs";
import { LOOPS } from "../server/content/partials.mjs";
import { renderSite, PAGES, PAGE_FILES, TEMPLATES, PAGE_TEMPLATES, DATA_FILES, MANAGED_FILES, applyEmail } from "../server/content/render.mjs";
import { docs, templates, allVisible, clone as cloneJson } from "./helpers.mjs";
import { buildSitemap, seasonICS, todayET, lastmods as deriveLastmods } from "../server/content/derive.mjs";
import { hashPassword, verifyPassword, signSession, verifySession, readCookie, sessionCookie, RateLimiter, adminConfigured, COOKIE_NAME } from "../server/admin/auth.mjs";
import { createStore } from "../server/admin/store.mjs";
import { parseUpload } from "../server/admin/media.mjs";
import { validateContent, validateCollection, validateLatest, prepareEvents, EVENT_STATUSES } from "../server/admin/validate.mjs";
import { loadDrafts, publishSite } from "../server/admin/publish.mjs";
import { handleAdminSession } from "../server/api/admin/session.mjs";
import { handleAdminState } from "../server/api/admin/state.mjs";
import { handleAdminPublish } from "../server/api/admin/publish.mjs";
import { handleAdminUpload } from "../server/api/admin/upload.mjs";
import { sitemapText, lastmods as scriptLastmods } from "../scripts/sitemap.mjs";
import { seasonICS as scriptSeasonICS } from "../scripts/season-ics.mjs";

const R = path.resolve(new URL("..", import.meta.url).pathname);
const rd = (f) => readFileSync(path.join(R, f), "utf8");
const json = (f) => JSON.parse(rd(f));
const ORIGIN = "https://jaysteeljewelry.github.io";

// Templates are the source of truth for every page (an unpublished page has no public file on disk).
const committed = () => ({ pages: templates(), ...docs() });

/* ---------------- inline rich text ---------------- */

test("renderInline escapes HTML first and only allows bold, italic and safe links", () => {
  assert.equal(renderInline("<script>alert(1)</script> & \"x\""), "&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;x&quot;");
  assert.equal(renderInline("**bold** and *italic*"), "<strong>bold</strong> and <em>italic</em>");
  assert.equal(renderInline("[Markets](/markets/)"), '<a href="/markets/">Markets</a>');
  assert.equal(renderInline("[mail](mailto:hi@example.com)"), '<a href="mailto:hi@example.com">mail</a>');
  assert.equal(renderInline("[site](https://example.com/a)"), '<a href="https://example.com/a">site</a>');
  assert.equal(renderInline("[top](#top)"), '<a href="#top">top</a>');
  // hostile hrefs are refused entirely: the label stays, no anchor is made
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "//evil.example", "http://insecure.example", "https://x\"onmouseover=\"y"]) {
    const out = renderInline(`[x](${bad})`);
    assert.doesNotMatch(out, /<a\b/, bad);
    assert.match(out, /^x/);
  }
  // markup inside bold/italic is escaped, never interpreted
  assert.equal(renderInline("**<img src=x onerror=1>**"), "<strong>&lt;img src=x onerror=1&gt;</strong>");
  // email placeholder expands, then gets escaped like any other text
  assert.equal(renderInline("Write {{email}}", { email: "a@b.co" }), "Write a@b.co");
  assert.equal(renderInline("{{email}}", { email: "<b>@x.co" }), "&lt;b&gt;@x.co");
  assert.equal(renderPlain("Tom & Jerry"), "Tom &amp; Jerry");
  assert.equal(escapeHtml(null), "");
});

/* ---------------- auth ---------------- */

test("password hashing uses scrypt with a random salt and verifies in constant time", () => {
  const h1 = hashPassword("correct horse battery staple");
  const h2 = hashPassword("correct horse battery staple");
  assert.notEqual(h1, h2, "salted: two hashes of the same password differ");
  assert.match(h1, /^scrypt\$16384\$8\$1\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
  assert.equal(verifyPassword("correct horse battery staple", h1), true);
  assert.equal(verifyPassword("wrong password here", h1), false);
  assert.equal(verifyPassword("", h1), false);
  for (const bad of ["", null, "plain", "scrypt$1$1$1$a$b", "scrypt$16384$8$1$!!$!!", h1.replace(/\$[^$]+$/, "$")]) {
    assert.equal(verifyPassword("x", bad), false, String(bad));
  }
});

test("session cookies are HMAC signed, expire, and reject tampering", () => {
  const env = { ADMIN_SESSION_SECRET: randomBytes(32).toString("hex") };
  const now = 1_800_000_000_000;
  const token = signSession(env, now);
  assert.equal(verifySession(env, token, now), true);
  assert.equal(verifySession(env, token, now + 8 * 3600 * 1000 - 1000), true);
  assert.equal(verifySession(env, token, now + 8 * 3600 * 1000 + 1), false, "expires after 8h");
  assert.equal(verifySession({ ADMIN_SESSION_SECRET: "other secret" }, token, now), false, "wrong secret");
  const [payload, sig] = token.split(".");
  const forged = Buffer.from(JSON.stringify({ exp: Math.floor(now / 1000) + 999999, n: "x" })).toString("base64url");
  assert.equal(verifySession(env, `${forged}.${sig}`, now), false, "payload swap");
  assert.equal(verifySession(env, `${payload}.${sig.slice(0, -2)}AA`, now), false, "signature edit");
  assert.equal(verifySession(env, `${payload}.${sig}.extra`, now), false);
  assert.equal(verifySession(env, "", now), false);
  assert.equal(verifySession({}, token, now), false);
  assert.equal(verifySession(env, null, now), false);
});

test("cookie parsing and attributes", () => {
  const req = new Request("https://example.test/", { headers: { cookie: `a=1; ${COOKIE_NAME}=abc.def; b=2` } });
  assert.equal(readCookie(req), "abc.def");
  assert.equal(readCookie(new Request("https://example.test/")), "");
  const c = sessionCookie("tok", true);
  assert.match(c, /^jsj_admin=tok; Path=\/; HttpOnly; SameSite=Strict; Max-Age=28800; Secure$/);
  assert.doesNotMatch(sessionCookie("tok", false), /Secure/);
  assert.equal(adminConfigured({ ADMIN_PASSWORD_HASH: "x", ADMIN_SESSION_SECRET: "y" }), true);
  assert.equal(adminConfigured({ ADMIN_PASSWORD_HASH: "x" }), false);
  assert.equal(adminConfigured({}), false);
});

test("rate limiter throttles after max failures and recovers after the window", () => {
  const rl = new RateLimiter({ max: 3, windowMs: 1000 });
  const t = 10_000;
  assert.equal(rl.allow("ip", t), true);
  for (let i = 0; i < 3; i++) rl.fail("ip", t);
  assert.equal(rl.allow("ip", t), false);
  assert.equal(rl.allow("ip", t + 999), false);
  assert.equal(rl.allow("ip", t + 1000), true, "window resets");
  assert.equal(rl.allow("other-ip", t), true);
  rl.fail("ip2", t);
  assert.equal(rl.allow("ip2", t), true);
  rl.reset("ip2");
  assert.equal(rl.retryAfter("ip", t), 1);
  assert.equal(rl.retryAfter("ip2", t), 0);
});

/* ---------------- validators ---------------- */

const baseContent = () => JSON.parse(JSON.stringify(json("data/content.json")));
const baseCollection = () => JSON.parse(JSON.stringify(json("data/collection.json")));
const baseEvents = () => JSON.parse(JSON.stringify(json("data/events.json")));
const baseApproved = () => JSON.parse(JSON.stringify(json("data/approved_events.json")));
const baseLatest = () => JSON.parse(JSON.stringify(json("data/latest_post.json")));

test("the committed content, collection, events and latest post all validate", () => {
  assert.deepEqual(validateContent(baseContent()).errors, []);
  assert.deepEqual(validateCollection(baseCollection()).errors, []);
  assert.deepEqual(validateLatest(baseLatest()).errors, []);
  const ev = baseEvents();
  assert.deepEqual(prepareEvents({ events: ev, approved: baseApproved(), currentEvents: ev }).errors, []);
});

test("content validation rejects brand terms, phone links, bad emails, unknown fields and shape breaks", () => {
  const c1 = baseContent();
  c1.pages.home.brand.material = "Handmade jewelry in Jacksonville";
  assert.match(validateContent(c1).errors.join("\n"), /forbidden brand term/);

  for (const word of ["wholesale", "Square", "Hyatt Place", "Park Street"]) {
    const c = baseContent();
    c.site.footerBlurb = `Visit our ${word} booth`;
    assert.match(validateContent(c).errors.join("\n"), /forbidden brand term/, word);
  }

  const c2 = baseContent();
  c2.site.email = "not-an-email";
  assert.match(validateContent(c2).errors.join("\n"), /valid email/);

  const c3 = baseContent();
  c3.pages.home.extra = "nope";
  assert.match(validateContent(c3).errors.join("\n"), /unknown field/);

  const c4 = baseContent();
  c4.site.footerEditorial = "Call our booth at 323 2898";
  assert.match(validateContent(c4).errors.join("\n"), /phone/);
  const c5 = baseContent();
  c5.pages.home.brand.material = "Write to secret woods farm today";
  assert.match(validateContent(c5).errors.join("\n"), /phone link, phone number or home address/);

  const c6 = baseContent();
  c6.pages.home.brand.material = "<script>alert(1)</script>";
  // Markup is allowed as text (it gets escaped at render); control characters are not.
  assert.equal(validateContent(c6).ok, true);
  const c7 = baseContent();
  c7.pages.home.brand.material = "bad\u0000text";
  assert.match(validateContent(c7).errors.join("\n"), /control characters/);

  const c8 = baseContent();
  c8.site.socials[0].url = "javascript:alert(1)";
  assert.match(validateContent(c8).errors.join("\n"), /https:\/\//);
  const c9 = baseContent();
  c9.site.socials.push({ ...c9.site.socials[0] });
  assert.match(validateContent(c9).errors.join("\n"), /duplicate network/);

  const c10 = baseContent();
  delete c10.pages.markets.hero.lede;
  assert.match(validateContent(c10).errors.join("\n"), /missing/);
  const c11 = baseContent();
  c11.pages.home.perks = [];
  assert.match(validateContent(c11).errors.join("\n"), /1-8 perks/);
  const c12 = baseContent();
  c12.pages.links = { meta: { title: "x" } };
  assert.match(validateContent(c12).errors.join("\n"), /pages\.links: unknown page/);
  // socials: the landing tick is `landing`; the old `links` key is gone
  const c13 = baseContent();
  c13.site.socials[0].links = true;
  assert.match(validateContent(c13).errors.join("\n"), /unknown field/);
  const c14 = baseContent();
  c14.site.socials[0].landing = "yes";
  assert.match(validateContent(c14).errors.join("\n"), /landing must be true or false/);
  assert.equal(validateContent(null).ok, false);
});

test("visibility flags: home and 404 stay published, menu is only for collection/markets/circuit, unpublishing clears the menu", () => {
  // Any valid visibility state is accepted, including the current committed one.
  assert.deepEqual(validateContent(baseContent()).errors, []);
  const hidden = baseContent();
  hidden.pages.collection = { ...hidden.pages.collection, published: false, menu: false };
  hidden.pages.markets = { ...hidden.pages.markets, menu: false };
  hidden.pages.circuit = { ...hidden.pages.circuit, published: false, menu: false };
  assert.deepEqual(validateContent(hidden).errors, [], "published pages may be hidden from the menu");

  for (const key of ["home", "notfound"]) {
    const c = baseContent();
    c.pages[key].published = false;
    assert.match(validateContent(c).errors.join("\n"), new RegExp(`pages\\.${key}\\.published: this page must stay published`));
  }
  for (const key of ["home", "notfound", "privacy", "shop"]) {
    const c = baseContent();
    c.pages[key].menu = true;
    assert.match(validateContent(c).errors.join("\n"), new RegExp(`pages\\.${key}\\.menu: only collection, markets and circuit`));
  }
  for (const key of ["collection", "markets", "circuit"]) {
    const c = baseContent();
    c.pages[key] = { ...c.pages[key], published: false, menu: true };
    assert.match(validateContent(c).errors.join("\n"), new RegExp(`pages\\.${key}\\.menu: turn Show in menu off`));
  }
  const badType = baseContent();
  badType.pages.markets.published = "yes";
  delete badType.pages.markets.menu;
  const errs = validateContent(badType).errors.join("\n");
  assert.match(errs, /pages\.markets\.published: must be true or false/);
  assert.match(errs, /pages\.markets\.menu: must be true or false/);
  // circuit is a page in its own right: meta is required, and no content groups are invented for it
  const noMeta = baseContent();
  delete noMeta.pages.circuit.meta;
  assert.match(validateContent(noMeta).errors.join("\n"), /pages\.circuit\.meta: must be an object/);
});

test("collection validation keeps the lookbook closed: no prices, no bad paths, ids and files must match", () => {
  const c1 = baseCollection();
  c1.forSaleOnline = true;
  assert.match(validateCollection(c1).errors.join("\n"), /checkout stays off/);

  const c2 = baseCollection();
  c2.pieces[0].price = 40;
  assert.match(validateCollection(c2).errors.join("\n"), /unknown field|no price/);

  const c3 = baseCollection();
  c3.pieces[0].id = "BAD ID";
  assert.match(validateCollection(c3).errors.join("\n"), /lowercase letters/);

  const c4 = baseCollection();
  c4.pieces[1].id = c4.pieces[0].id;
  assert.match(validateCollection(c4).errors.join("\n"), /duplicate id/);

  const c5 = baseCollection();
  c5.pieces[0].poster = "/media/reels/web/other.jpg";
  assert.match(validateCollection(c5).errors.join("\n"), /named after the piece id/);

  const c6 = baseCollection();
  c6.pieces[0].video = "https://evil.example/x.mp4";
  assert.match(validateCollection(c6).errors.join("\n"), /\/media\/reels\/web/);

  const c7 = baseCollection();
  c7.pieces[0].summary = "totally wholesale";
  assert.match(validateCollection(c7).errors.join("\n"), /forbidden brand term/);

  const c8 = baseCollection();
  c8.pieces = [];
  assert.equal(validateCollection(c8).ok, false);

  const c9 = baseCollection();
  c9.updated = "yesterday";
  assert.match(validateCollection(c9).errors.join("\n"), /YYYY-MM-DD/);

  // every committed poster and reel exists on disk (the publish check enforces the same rule)
  for (const p of baseCollection().pieces) {
    assert.ok(existsSync(path.join(R, p.poster.slice(1))), p.poster);
    assert.ok(existsSync(path.join(R, p.video.slice(1))), p.video);
  }
});

test("latest post validation allows null and checks links, platforms, image paths and store mentions", () => {
  assert.equal(validateLatest({ latest: null }).ok, true);
  const ok = { latest: { permalink: "https://www.instagram.com/p/abc/", platform: "instagram", caption: "New stop", date: "2026-12-20T15:00:00Z" } };
  assert.equal(validateLatest(ok).ok, true);
  assert.equal(validateLatest({ ...ok, latest: { ...ok.latest, image: "/assets/latest/latest-post.jpg", image_w: 1080, image_h: 1350 } }).ok, true);

  assert.match(validateLatest({ latest: { ...ok.latest, permalink: "http://instagram.com/p/x" } }).errors.join("\n"), /https link/);
  assert.match(validateLatest({ latest: { ...ok.latest, permalink: "https://evil.example/p" } }).errors.join("\n"), /https link/);
  assert.match(validateLatest({ latest: { ...ok.latest, platform: "myspace" } }).errors.join("\n"), /platform/);
  assert.match(validateLatest({ latest: { ...ok.latest, date: "not a date" } }).errors.join("\n"), /ISO/);
  assert.match(validateLatest({ latest: { ...ok.latest, image: "/media/reels/web/x.jpg" } }).errors.join("\n"), /upload an image/);
  assert.match(validateLatest({ latest: { ...ok.latest, caption: "Shop at square.com" } }).errors.join("\n"), /store links/);
  assert.match(validateLatest({ latest: { ...ok.latest, image_w: -3 } }).errors.join("\n"), /pixel size/);
  assert.equal(validateLatest({ latest: [] }).ok, false);
  assert.equal(validateLatest(null).ok, false);
});

test("prepareEvents validates rows, marks Studio ownership and only moves `updated` when rows change", () => {
  const cur = baseEvents();
  const now = "2026-12-22";
  const same = prepareEvents({ events: cur, approved: baseApproved(), currentEvents: cur, today: now });
  assert.equal(same.ok, true);
  assert.equal(same.events.managedBy, "studio");
  assert.equal(same.events.updated, cur.updated, "unchanged rows keep the old updated date");

  const edited = baseEvents();
  edited.events[0].name = "Riverside Night Market — edited";
  const changed = prepareEvents({ events: edited, approved: baseApproved(), currentEvents: cur, today: now });
  assert.equal(changed.ok, true);
  assert.equal(changed.events.updated, now, "a real edit stamps today");

  // key order alone is not an edit
  const reordered = baseEvents();
  reordered.events = reordered.events.map((e) => Object.fromEntries(Object.entries(e).reverse()));
  assert.equal(prepareEvents({ events: reordered, approved: baseApproved(), currentEvents: cur, today: now }).events.updated, cur.updated);

  // a future-dated `updated` is never pulled backwards
  const future = { ...baseEvents(), updated: "2030-01-01" };
  assert.equal(prepareEvents({ events: edited, approved: baseApproved(), currentEvents: future, today: now }).events.updated, "2030-01-01");

  // empty optional strings are dropped
  const blank = baseEvents();
  blank.events[0].start = "";
  blank.events[0].endDate = "";
  const out = prepareEvents({ events: blank, approved: baseApproved(), currentEvents: cur, today: now });
  assert.equal(out.ok, true);
  assert.equal("start" in out.events.events[0], false);
  assert.equal("endDate" in out.events.events[0], false);

  const bad = baseEvents();
  bad.events[0].date = "2026-02-31";
  assert.match(prepareEvents({ events: bad, approved: baseApproved(), currentEvents: cur }).errors.join("\n"), /real YYYY-MM-DD/);
  const bad2 = baseEvents();
  bad2.events[0].status = "maybe";
  assert.match(prepareEvents({ events: bad2, approved: baseApproved(), currentEvents: cur }).errors.join("\n"), /known status/);
  const bad3 = baseEvents();
  bad3.events[0].city = "Jacksonville";
  assert.match(prepareEvents({ events: bad3, approved: baseApproved(), currentEvents: cur }).errors.join("\n"), /City, FL/);
  const bad4 = baseEvents();
  bad4.events[0].secret = "x";
  assert.match(prepareEvents({ events: bad4, approved: baseApproved(), currentEvents: cur }).errors.join("\n"), /unknown field/);
  const bad5 = baseEvents();
  bad5.events[1].id = bad5.events[0].id;
  assert.match(prepareEvents({ events: bad5, approved: baseApproved(), currentEvents: cur }).errors.join("\n"), /duplicate id/);
  const bad6 = baseEvents();
  bad6.events[0].start = "9am";
  assert.match(prepareEvents({ events: bad6, approved: baseApproved(), currentEvents: cur }).errors.join("\n"), /HH:MM/);
  assert.equal(prepareEvents({ events: { events: "x" }, approved: baseApproved() }).ok, false);
  assert.equal(prepareEvents({ events: cur, approved: { ids: "x" } }).ok, false);
  assert.ok(EVENT_STATUSES.includes("booked"));

  const note = prepareEvents({ events: cur, approved: { ...baseApproved(), note: "keep" }, currentEvents: cur, today: now });
  assert.equal(note.approved.note, "keep");
  assert.ok(Array.isArray(note.approved.ids));
});

test("email edits flow into every mailto, address text and data-email without breaking client scripts", () => {
  const html = `<a href="mailto:old@example.com?subject=Hi">old@example.com</a><form data-email="old@example.com"></form><script>const f = document.querySelector("form").dataset.email;</script>`;
  const out = applyEmail(html, "new@example.com");
  assert.match(out, /href="mailto:new@example\.com\?subject=Hi"/);
  assert.match(out, />new@example\.com<\/a>/);
  assert.match(out, /data-email="new@example\.com"/);
  assert.doesNotMatch(out, /old@example\.com/);
  assert.match(out, /<script>/);
});

/* ---------------- renderer + drift guard ---------------- */

test("committed public pages and data are exactly what renderSite() produces (drift guard)", () => {
  const c = committed();
  const out = renderSite(c);
  for (const f of DATA_FILES) {
    assert.equal(rd(f), out[f], `${f} differs from renderSite() of the committed data — the committed file and data/content.json have drifted apart`);
  }
  for (const p of PAGES) {
    if (out[p] === null) {
      assert.equal(existsSync(path.join(R, p)), false, `${p} is unpublished in data/content.json but the public file still exists — unpublish it in Studio`);
    } else {
      assert.equal(existsSync(path.join(R, p)), true, `${p} is published but its public file is missing — publish it in Studio`);
      assert.equal(rd(p), out[p], `${p} differs from renderSite() of the committed data — the committed file and data/content.json have drifted apart`);
    }
  }
});

test("derived sitemap.xml and season.ics match the standalone scripts byte for byte", () => {
  const c = committed();
  const data = { feed: c.events, post: c.latest, collection: c.collection, pages: c.content.pages };
  assert.equal(buildSitemap(data), sitemapText());
  assert.deepEqual(deriveLastmods(data), scriptLastmods(data));
  assert.equal(seasonICS(c.events, c.approved), scriptSeasonICS(c.events, c.approved));
  assert.equal(rd("sitemap.xml"), buildSitemap(data));
  assert.equal(rd("season.ics"), seasonICS(c.events, c.approved));
  // The sitemap filters by the same page flags as the Studio renderer (all-visible vs. committed).
  assert.equal(buildSitemap({ ...data, pages: allVisible(c.content).pages }), sitemapText({ ...data, pages: allVisible(c.content).pages, feed: data.feed, post: data.post, collection: data.collection }));
});

test("every marker in the committed templates has a matching content field", () => {
  const c = committed();
  for (const tpl of TEMPLATES) assert.equal(typeof rd(tpl), "string", "template missing: " + tpl);
  assert.equal(TEMPLATES.length, PAGES.length);
  for (const p of PAGES) {
    const src = c.pages[p];
    const opens = (src.match(/<!--ed:[A-Za-z0-9_.]+-->/g) || []).length;
    const closes = (src.match(/<!--\/ed:[A-Za-z0-9_.]+-->/g) || []).length;
    assert.equal(opens, closes, p);
    for (const m of src.matchAll(/<!--ed:([A-Za-z0-9_.]+)-->/g)) {
      const v = m[1].split(".").reduce((o, k) => (o == null ? undefined : o[k]), c.content);
      assert.equal(typeof v, "string", `${p}: ${m[1]}`);
    }
    for (const m of src.matchAll(/<!--ed-loop:([a-z0-9-]+)-->/g)) assert.ok(LOOPS[m[1]], `${p}: loop ${m[1]}`);
    const ifOpens = (src.match(/<!--ed-if:[a-z0-9:-]+-->/g) || []).length;
    const ifCloses = (src.match(/<!--\/ed-if:[a-z0-9:-]+-->/g) || []).length;
    assert.equal(ifOpens, ifCloses, p + ": balanced ed-if markers");
    for (const m of src.matchAll(/<!--ed-if:pub:([a-z0-9]+)-->/g)) assert.ok(c.content.pages[m[1]], `${p}: condition page ${m[1]}`);
  }
});

test("editing content re-renders only inside the marked regions; page structure and CSP stay put", () => {
  const c = committed();
  c.content.pages.home.brand.material = "A **new** line with *style* and [a link](/collection/)";
  c.content.site.email = "studio@example.com";
  c.content.pages.home.meta.title = "New landing title";
  const out = renderSite(c);
  const home = out["index.html"];
  assert.match(home, /<!--ed:pages\.home\.brand\.material-->A <strong>new<\/strong> line with <em>style<\/em> and <a href="\/collection\/">a link<\/a><!--\/ed:pages\.home\.brand\.material-->/);
  assert.match(home, /<title>New landing title<\/title>/);
  assert.match(home, /<meta property="og:title" content="New landing title">/);
  assert.match(home, /<meta name="twitter:title" content="New landing title">/);
  assert.match(home, /mailto:studio@example\.com/);
  assert.doesNotMatch(home, /jaysteeljewelry@gmail\.com/);
  // everything outside a marker is untouched
  const strip = (h) => h.replace(/<!--ed:[^>]*-->[\s\S]*?<!--\/ed:[^>]*-->/g, "").replace(/<\/?title>[^<]*<\/title>/g, "");
  const csp = (h) => (h.match(/<meta http-equiv="Content-Security-Policy"[^>]+>/) || [""])[0];
  assert.equal(csp(home), csp(c.pages["index.html"]));
  assert.match(strip(home).replace(/<meta (?:name|property)="(?:og|twitter|description)[^>]*>/g, ""), /\S/);
});

test("loop regions render repeats and stay balanced: perks, social tiles, collection cards, menu and top bar", () => {
  const c = committed();
  c.content.pages.home.perks = ["One", "Two", "Three"];
  c.content.site.socials = c.content.site.socials.map((s) => ({ ...s, footer: s.id === "instagram", landing: s.id === "tiktok" }));
  const out = renderSite(c);
  const home = out["index.html"];
  assert.equal((home.match(/<li>(?:One|Two|Three)<\/li>/g) || []).length, 3);
  assert.match(home, /<li>Three<\/li>/);
  const socHrefs = [...home.matchAll(/<a class="soc" href="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(socHrefs.length, 1, "only the one network ticked for the landing page");
  assert.match(socHrefs[0], /tiktok\.com/);
  assert.doesNotMatch(home, /<a class="soc" href="[^"]*facebook/);

  // Collection cards: every published piece in list order.
  const col = { ...c, content: cloneJson(c.content) };
  col.content.pages.collection = { ...col.content.pages.collection, published: true, menu: true };
  col.collection = cloneJson(c.collection);
  col.collection.pieces = col.collection.pieces.slice(0, 2);
  col.collection.pieces[0].name = "First Featured Piece";
  const colOut = renderSite(col)["collection/index.html"];
  assert.equal((colOut.match(/class="piece-card piece-card--full"/g) || []).length, 2);
  assert.match(colOut, /<h2 class="piece-card__name">First Featured Piece<\/h2>/);
  assert.ok(colOut.indexOf("First Featured Piece") < colOut.indexOf(col.collection.pieces[1].name), "order follows the list");
  assert.match(colOut, /<p class="piece-count" id="piece-count"[^>]*>2 pieces<\/p>/);

  // Menu and top-bar loops: one entry per published + menu-enabled page.
  const m = cloneJson(c);
  m.content = cloneJson(c.content);
  m.content.pages.collection.menu = false;
  m.content.pages.markets.menu = true;
  m.content.pages.circuit.menu = true;
  const mo = renderSite(m);
  const menu = mo["index.html"].slice(mo["index.html"].indexOf('<nav class="smenu"'), mo["index.html"].indexOf("</nav>", mo["index.html"].indexOf('<nav class="smenu"')));
  assert.ok(!menu.includes('href="/collection/"'), "collection hidden from the menu");
  assert.equal((menu.match(/href="\/markets\/"/g) || []).length, 1);
  assert.equal((menu.match(/href="\/circuit\/"/g) || []).length, 1);
  const top = mo["privacy/index.html"].match(/<nav class="sbar__nav" aria-label="Primary">([\s\S]*?)<\/nav>/)[1];
  assert.ok(!top.includes('href="/collection/"'));
  assert.ok(top.includes('href="/markets/"') && top.includes('href="/circuit/"'));
});

test("latest post is written to data/latest_post.json; the landing page does not embed it", () => {
  const c = committed();
  c.latest = { latest: null };
  const off = renderSite(c);
  assert.equal(off["data/latest_post.json"], '{\n  "latest": null\n}\n');
  c.latest = { latest: { permalink: "https://www.instagram.com/p/xyz/", platform: "instagram", caption: "See you Saturday", date: "2026-12-20T15:00:00Z" } };
  const on = renderSite(c);
  assert.match(on["data/latest_post.json"], /See you Saturday/);
  assert.match(on["data/latest_post.json"], /instagram\.com\/p\/xyz\//);
  assert.equal(on["index.html"], off["index.html"], "the landing page markup does not embed the post");
  assert.equal(on["sitemap.xml"], off["sitemap.xml"], "a stored post does not date any public page");
  // The post file is still fetched by the retired home card script, kept as a module for later.
  const js = rd("assets/home.js");
  assert.match(js, /data\/latest_post\.json/);
});

test("renderer honors visibility: unpublished pages render null, published pages follow the menu switch", () => {
  const base = committed();
  const all = allVisible(base.content);
  // Unpublish collection: page is null, nothing links to it, sitemap drops it.
  const c1 = cloneJson(base); c1.content = cloneJson(all);
  c1.content.pages.collection = { ...c1.content.pages.collection, published: false, menu: false };
  const o1 = renderSite(c1);
  assert.equal(o1["collection/index.html"], null);
  assert.ok(!o1["index.html"].includes('href="/collection/"'));
  assert.ok(!o1["markets/index.html"].includes('href="/collection/"'));
  assert.doesNotMatch(o1["sitemap.xml"], /\/collection\//);
  // Publish collection but hide it from the menu: page exists, menu and footer links stay hidden, CTA shows.
  const c2 = cloneJson(base); c2.content = cloneJson(all);
  c2.content.pages.collection = { ...c2.content.pages.collection, published: true, menu: false };
  const o2 = renderSite(c2);
  assert.equal(typeof o2["collection/index.html"], "string");
  assert.match(o2["index.html"], /href="\/collection\/"/);
  const menu2 = o2["index.html"].slice(o2["index.html"].indexOf('<nav class="smenu"'), o2["index.html"].indexOf("</nav>", o2["index.html"].indexOf('<nav class="smenu"')));
  assert.ok(!menu2.includes('href="/collection/"'));
  const foot2 = o2["privacy/index.html"].slice(o2["privacy/index.html"].indexOf('<div class="sfoot">'));
  assert.ok(!foot2.includes('href="/collection/"'));
  assert.match(o2["sitemap.xml"], /\/collection\//);
  // Unpublish markets: no page links to /markets/ and collection cards drop "See it in person".
  const c3 = cloneJson(base); c3.content = cloneJson(all);
  c3.content.pages.markets = { ...c3.content.pages.markets, published: false, menu: false };
  const o3 = renderSite(c3);
  assert.equal(o3["markets/index.html"], null);
  for (const p of PAGES) if (typeof o3[p] === "string") assert.ok(!o3[p].includes('href="/markets/"'), p + " links to unpublished markets");
  assert.ok(!o3["collection/index.html"].includes("See it in person"));
  assert.doesNotMatch(o3["sitemap.xml"], /\/markets\//);
  // Unpublish circuit and privacy: their links disappear from every page and the sitemap.
  const c4 = cloneJson(base); c4.content = cloneJson(all);
  c4.content.pages.circuit = { ...c4.content.pages.circuit, published: false, menu: false };
  c4.content.pages.privacy = { ...c4.content.pages.privacy, published: false, menu: false };
  const o4 = renderSite(c4);
  assert.equal(o4["circuit/index.html"], null);
  assert.equal(o4["privacy/index.html"], null);
  for (const p of PAGES) if (typeof o4[p] === "string") { assert.ok(!o4[p].includes('href="/circuit/"'), p + " links to unpublished circuit"); assert.ok(!o4[p].includes('href="/privacy/"'), p + " links to unpublished privacy"); }
  assert.doesNotMatch(o4["sitemap.xml"], /\/circuit\//);
  assert.doesNotMatch(o4["sitemap.xml"], /\/privacy\//);
});

test("an unknown marker key, loop name or condition throws instead of shipping broken HTML", () => {
  const c = committed();
  c.pages["index.html"] = c.pages["index.html"].replace("</body>", "<!--ed:pages.home.nope-->x<!--/ed:pages.home.nope--></body>");
  assert.throws(() => renderSite(c), /content field missing/);
  const c2 = committed();
  c2.pages["index.html"] = c2.pages["index.html"].replace("</body>", "<!--ed-loop:nope-->x<!--/ed-loop:nope--></body>");
  assert.throws(() => renderSite(c2), /unknown loop region/);
  const c3 = committed();
  c3.pages["index.html"] = c3.pages["index.html"].replace("</body>", "<!--ed:pages.home.brand.material-->x</body>");
  assert.throws(() => renderSite(c3), /unbalanced/);
  const c4 = committed();
  c4.pages["index.html"] = c4.pages["index.html"].replace("</body>", "<!--ed-if:pub:nope-->x<!--/ed-if:pub:nope--></body>");
  assert.throws(() => renderSite(c4), /unknown page in condition/);
  const c5 = committed();
  c5.pages["index.html"] = c5.pages["index.html"].replace("</body>", "<!--ed-if:nope-->x<!--/ed-if:nope--></body>");
  assert.throws(() => renderSite(c5), /unknown edit condition/);
});

/* ---------------- uploads ---------------- */

const b64 = (buf) => buf.toString("base64");
const mp4 = () => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom"), Buffer.alloc(64, 1)]);
const jpg = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 2)]);
const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 3)]);
const webp = () => Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.alloc(32, 4)]);

test("upload parser checks kind, slug, size and magic bytes before anything is written", () => {
  const reel = parseUpload({ kind: "piece-reel", slug: "gold-bar-chain", data: b64(mp4()) });
  assert.equal(reel.path, "media/reels/web/gold-bar-chain.mp4");
  assert.equal(reel.url, "/media/reels/web/gold-bar-chain.mp4");
  assert.equal(reel.bytes, mp4().length);
  assert.equal(parseUpload({ kind: "piece-poster", slug: "gold-bar-chain", data: b64(jpg()) }).url, "/media/reels/web/gold-bar-chain.jpg");
  assert.equal(parseUpload({ kind: "latest-image", slug: "latest-post", data: b64(png()) }).url, "/assets/latest/latest-post.png");
  assert.equal(parseUpload({ kind: "latest-image", slug: "latest-post", data: b64(webp()) }).url, "/assets/latest/latest-post.webp");
  assert.equal(parseUpload({ kind: "latest-image", slug: "latest-post", data: b64(jpg()) }).url, "/assets/latest/latest-post.jpg");

  // mislabelled files are refused by content, not by name
  assert.equal(parseUpload({ kind: "piece-reel", slug: "abc", data: b64(jpg()) }).error, "unsupported_file");
  assert.equal(parseUpload({ kind: "piece-poster", slug: "abc", data: b64(png()) }).error, "unsupported_file");
  assert.equal(parseUpload({ kind: "latest-image", slug: "latest-post", data: b64(mp4()) }).error, "unsupported_file");
  // path traversal in the slug never reaches the filesystem
  for (const slug of ["../evil", "a/b", "A", "x", "a".repeat(60), ""]) {
    assert.equal(parseUpload({ kind: "latest-image", slug, data: b64(jpg()) }).error, "invalid_slug", slug);
  }
  assert.equal(parseUpload({ kind: "video", slug: "abc", data: b64(mp4()) }).error, "unknown_kind");
  assert.equal(parseUpload({ kind: "piece-reel", slug: "abc", data: "not base64!!" }).error, "invalid_data");
  assert.equal(parseUpload({ kind: "piece-reel", slug: "abc", data: "" }).error, "invalid_data");
  assert.equal(parseUpload(null).error, "invalid_upload");
  // oversized decoded payload (> 2.5 MB) — base64 string stays under the request cap
  const big = Buffer.concat([mp4(), Buffer.alloc(2_600_000, 7)]);
  assert.equal(parseUpload({ kind: "piece-reel", slug: "big-reel", data: b64(big) }).error, "file_too_large");
});

/* ---------------- local publish + handlers + temp repo copy ---------------- */

function tempSite() {
  const dir = mkdtempSync(path.join(tmpdir(), "jsj-studio-"));
  const files = [
    ...TEMPLATES,
    ...DATA_FILES,
    ...PAGES.filter((p) => existsSync(path.join(R, p))), // unpublished pages have no public file
    ...baseCollection().pieces.flatMap((p) => [p.poster.slice(1), p.video.slice(1)]),
  ];
  for (const rel of new Set(files)) cpSync(path.join(R, rel), path.join(dir, rel));
  return dir;
}
const snapshot = (dir) => Object.fromEntries(MANAGED_FILES.map((f) => [f, existsSync(path.join(dir, f)) ? readFileSync(path.join(dir, f)) : null]));

const envFor = (root, extra = {}) => ({
  ADMIN_PASSWORD_HASH: hashPassword("studio test password"),
  ADMIN_SESSION_SECRET: randomBytes(32).toString("hex"),
  ADMIN_LOCAL_ROOT: root,
  ...extra,
});

const adminReq = (url, { method = "GET", cookie = "", body, sameOrigin = true, header = true, ip = "1.2.3.4" } = {}) => {
  const headers = { ...(cookie ? { cookie } : {}), ...(header ? { "x-jsj-admin": "1" } : {}), "x-forwarded-for": ip, ...(body !== undefined ? { "content-type": "application/json" } : {}) };
  if (!sameOrigin) headers.origin = "https://evil.example";
  return new Request(url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
};
const login = async (env, deps = {}, ip = "1.2.3.4") => {
  const res = await handleAdminSession(
    adminReq(`${ORIGIN}/api/admin/session`, { method: "POST", body: { password: "studio test password" }, ip }),
    env,
    deps,
  );
  assert.equal(res.status, 200);
  const cookie = res.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly; SameSite=Strict/);
  return cookie.split(";")[0];
};

test("session handler: configuration, login, cookie, throttling and logout", async () => {
  const dir = tempSite();
  try {
    const env = envFor(dir);
    const rl = new RateLimiter({ max: 3, windowMs: 60_000 });
    let now = 1_000_000;
    const deps = { limiter: rl, now: () => now };

    const g0 = await (await handleAdminSession(adminReq(`${ORIGIN}/api/admin/session`), env, deps)).json();
    assert.deepEqual(g0, { configured: true, authenticated: false, mode: "local", label: "local working tree", storageReady: true });

    const offGet = await (await handleAdminSession(adminReq(`${ORIGIN}/api/admin/session`), {}, deps)).json();
    assert.equal(offGet.configured, false);
    assert.equal(offGet.authenticated, false);
    const off = await handleAdminSession(adminReq(`${ORIGIN}/api/admin/session`, { method: "POST", body: { password: "studio test password" } }), {}, deps);
    assert.equal(off.status, 503);
    assert.equal((await off.json()).error, "admin_not_configured");

    // cross-site or missing header is refused before the password is checked
    assert.equal((await handleAdminSession(adminReq(`${ORIGIN}/api/admin/session`, { method: "POST", body: { password: "studio test password" }, sameOrigin: false }), env, deps)).status, 403);
    assert.equal((await handleAdminSession(adminReq(`${ORIGIN}/api/admin/session`, { method: "POST", body: { password: "studio test password" }, header: false }), env, deps)).status, 403);

    // wrong password three times, then throttled even with the right one
    for (let i = 0; i < 3; i++) {
      const bad = await handleAdminSession(adminReq(`${ORIGIN}/api/admin/session`, { method: "POST", body: { password: "wrong password!!" }, ip: "9.9.9.9" }), env, deps);
      assert.equal(bad.status, 401);
    }
    const limited = await handleAdminSession(adminReq(`${ORIGIN}/api/admin/session`, { method: "POST", body: { password: "studio test password" }, ip: "9.9.9.9" }), env, deps);
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get("retry-after")) >= 1);
    now += 61_000;
    const okAgain = await handleAdminSession(adminReq(`${ORIGIN}/api/admin/session`, { method: "POST", body: { password: "studio test password" }, ip: "9.9.9.9" }), env, deps);
    assert.equal(okAgain.status, 200);

    // a valid login authenticates GET, DELETE clears the cookie
    const cookie = await login(env, deps);
    const g1 = await (await handleAdminSession(adminReq(`${ORIGIN}/api/admin/session`, { cookie }), env, deps)).json();
    assert.equal(g1.authenticated, true);
    const del = await handleAdminSession(adminReq(`${ORIGIN}/api/admin/session`, { method: "DELETE", cookie }), env, deps);
    assert.equal(del.status, 200);
    assert.match(del.headers.get("set-cookie"), /Max-Age=0/);
    assert.equal((await handleAdminSession(adminReq(`${ORIGIN}/api/admin/session`, { method: "PUT" }), env, deps)).status, 405);

    // secure flag follows the forwarded protocol
    const httpsReq = new Request(`${ORIGIN}/api/admin/session`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN, "x-jsj-admin": "1", "x-forwarded-proto": "https", "x-forwarded-for": "8.8.8.8" },
      body: JSON.stringify({ password: "studio test password" }),
    });
    const httpsRes = await handleAdminSession(httpsReq, env, deps);
    assert.equal(httpsRes.status, 200);
    assert.match(httpsRes.headers.get("set-cookie"), /; Secure$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("admin API routes require setup, same-origin header, session and a backing store", async () => {
  const dir = tempSite();
  try {
    const env = envFor(dir);
    const cookie = await login(env);
    const url = `${ORIGIN}/api/admin/state`;

    assert.equal((await handleAdminState(adminReq(url), env)).status, 401, "no cookie");
    assert.equal((await handleAdminState(adminReq(url, { cookie, sameOrigin: false }), env)).status, 403, "cross-origin");
    assert.equal((await handleAdminState(adminReq(url, { cookie, header: false }), env)).status, 403, "missing header");
    assert.equal((await handleAdminState(adminReq(url), {})).status, 503, "not configured");
    assert.equal((await handleAdminState(adminReq(`${ORIGIN}/api/admin/publish`, { method: "POST", cookie, body: {} }), env)).status, 405);
    // configured, valid session, but no local root and no GitHub token
    const noStore = { ADMIN_PASSWORD_HASH: env.ADMIN_PASSWORD_HASH, ADMIN_SESSION_SECRET: env.ADMIN_SESSION_SECRET };
    assert.equal((await handleAdminState(adminReq(url, { cookie }), noStore)).status, 503, "no store");
    assert.equal((await handleAdminUpload(adminReq(`${ORIGIN}/api/admin/upload`, { method: "POST", cookie, body: { kind: "piece-reel", slug: "x1", data: "" } }), {})).status, 503);

    const stateRes = await handleAdminState(adminReq(url, { cookie }), env);
    assert.equal(stateRes.status, 200);
    const st = await stateRes.json();
    assert.equal(st.mode, "local");
    assert.equal(st.label, "local working tree");
    assert.equal(st.content.version, 1);
    assert.ok(Array.isArray(st.collection.pieces));
    assert.ok(Array.isArray(st.events.events));
    assert.ok(st.latest && "latest" in st.latest);
    assert.equal("ADMIN_PASSWORD_HASH" in st, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("local publish: no-op when unchanged, validation errors leave files untouched, a real edit rewrites all drifted files", async () => {
  const dir = tempSite();
  try {
    const env = envFor(dir);
    const cookie = await login(env);
    const store = createStore(env);
    const before = snapshot(dir);
    const drafts = () => loadDrafts(store);
    const snap = await drafts();
    const committedDrafts = committed();
    delete committedDrafts.pages;
    assert.deepEqual(snap, committedDrafts, "temp copy matches the repo");

    // 1. the first Studio publish only marks the feed as Studio-managed; updated does not move
    const adopt = await publishSite({ store, drafts: snap, today: "2026-12-22" });
    assert.equal(adopt.ok, true, JSON.stringify(adopt.errors || []));
    assert.deepEqual(adopt.changed, ["data/events.json"]);
    const adoptedEvents = JSON.parse(readFileSync(path.join(dir, "data/events.json"), "utf8"));
    assert.equal(adoptedEvents.managedBy, "studio");
    assert.equal(adoptedEvents.updated, snap.events.updated, "adopting the feed does not move updated");
    assert.deepEqual(adoptedEvents.events, snap.events.events);
    const afterSnap = snapshot(dir);
    for (const f of MANAGED_FILES) if (f !== "data/events.json") assert.deepEqual(afterSnap[f], before[f], `${f} untouched on adoption`);
    const noop = await publishSite({ store, drafts: snap, today: "2026-12-22" });
    assert.equal(noop.ok, true);
    assert.deepEqual(noop.changed, [], "unchanged drafts write nothing");
    const afterAdopt = snapshot(dir);

    // 2. validation failure -> 400 with errors, nothing written
    const badDrafts = JSON.parse(JSON.stringify(snap));
    badDrafts.content.pages.home.brand.material = "Wholesale handmade square jewelry";
    const bad = await publishSite({ store, drafts: badDrafts });
    assert.equal(bad.ok, false);
    assert.equal(bad.status, 400);
    assert.ok(bad.errors.length > 0);
    assert.deepEqual(snapshot(dir), afterAdopt, "nothing written on validation failure");

    // 3. publishing a piece whose poster is missing from the repo is refused
    const noMedia = JSON.parse(JSON.stringify(snap));
    noMedia.collection.pieces[0].id = "brand-new-piece";
    noMedia.collection.pieces[0].video = "/media/reels/web/brand-new-piece.mp4";
    noMedia.collection.pieces[0].poster = "/media/reels/web/brand-new-piece.jpg";
    const nm = await publishSite({ store, drafts: noMedia });
    assert.equal(nm.ok, false);
    assert.match(nm.errors.join("\n"), /upload it first/);
    // 4. latest post image missing is refused too
    const noImg = JSON.parse(JSON.stringify(snap));
    noImg.latest = { latest: { permalink: "https://www.instagram.com/p/abc/", platform: "instagram", caption: "Hi", date: "2026-12-20T15:00:00Z", image: "/assets/latest/latest-post.jpg", image_w: 800, image_h: 1000 } };
    const ni = await publishSite({ store, drafts: noImg });
    assert.equal(ni.ok, false);
    assert.match(ni.errors.join("\n"), /latest post: image/);

    // 5. a real edit: email + landing copy + publish the collection with a renamed piece + event + latest post
    const edit = JSON.parse(JSON.stringify(snap));
    edit.content.site.email = "studio@example.com";
    edit.content.pages.home.brand.material = "New **claim** from Studio";
    edit.content.pages.collection = { ...edit.content.pages.collection, published: true, menu: true };
    edit.collection.pieces[0].name = "Renamed Piece";
    edit.events.events[0].name = "Edited Stop Name";
    edit.latest = { latest: { permalink: "https://www.instagram.com/p/newpost/", platform: "instagram", caption: "Fresh post", date: "2026-12-21T12:00:00Z" } };
    const res = await publishSite({ store, drafts: edit, today: "2026-12-22" });
    assert.equal(res.ok, true, JSON.stringify(res.errors || []));
    assert.equal(res.mode, "local");
    for (const f of ["index.html", "collection/index.html", "markets/index.html", "privacy/index.html", "shop/index.html", "404.html", "data/content.json", "data/collection.json", "data/events.json", "data/latest_post.json", "season.ics", "sitemap.xml"]) {
      assert.ok(res.changed.includes(f), f + " changed");
    }
    assert.deepEqual(res.removed, []);

    const after = await drafts();
    assert.equal(after.content.site.email, "studio@example.com");
    assert.equal(after.events.managedBy, "studio");
    assert.equal(after.events.updated, "2026-12-22");
    assert.equal(after.events.events[0].name, "Edited Stop Name");
    assert.equal(rd2(dir, "index.html").includes("New <strong>claim</strong> from Studio"), true);
    assert.equal(rd2(dir, "index.html").includes("studio@example.com"), true);
    assert.equal(rd2(dir, "collection/index.html").includes("Renamed Piece"), true);
    assert.equal(rd2(dir, "data/approved_events.json"), readFileSync(path.join(R, "data/approved_events.json"), "utf8"));
    assert.match(rd2(dir, "data/latest_post.json"), /Fresh post/);
    assert.match(rd2(dir, "index.html"), /\/assets\/fonts/); // still a full page
    assert.ok(!rd2(dir, "index.html").includes("jaysteeljewelry@gmail.com"), "old email gone from home");
    assert.ok(!rd2(dir, "collection/index.html").includes("jaysteeljewelry@gmail.com"), "old email gone from collection mailto links");
    assert.match(rd2(dir, "data/events.json"), /"managedBy": "studio"/);

    // published tree is now a fixpoint: a second publish changes nothing
    const again = await publishSite({ store, drafts: after, today: "2026-12-23" });
    assert.equal(again.ok, true);
    assert.deepEqual(again.changed, [], "second publish is a no-op");
    assert.deepEqual(again.removed, []);
    // events.updated stays at the day the rows actually changed
    assert.equal((await drafts()).events.updated, "2026-12-22");

    // 6. unpublish the collection: the public file is deleted, every link and the sitemap drop it, the template stays
    const hide = JSON.parse(JSON.stringify(after));
    hide.content.pages.collection = { ...hide.content.pages.collection, published: false, menu: false };
    const un = await publishSite({ store, drafts: hide, today: "2026-12-23" });
    assert.equal(un.ok, true, JSON.stringify(un.errors || []));
    assert.deepEqual(un.removed, ["collection/index.html"]);
    assert.ok(un.changed.includes("collection/index.html"));
    assert.equal(existsSync(path.join(dir, "collection/index.html")), false, "unpublished page file is gone");
    assert.equal(existsSync(path.join(dir, "collection")), false, "empty page folder is cleaned up");
    assert.ok(existsSync(path.join(dir, "server/content/templates/collection/index.html")), "the template stays so the page can return");
    assert.ok(!rd2(dir, "index.html").includes('href="/collection/"'), "collection CTA hidden");
    assert.ok(!rd2(dir, "sitemap.xml").includes("/collection/"), "sitemap drops the page");
    for (const f of ["index.html", "markets/index.html", "privacy/index.html", "shop/index.html", "404.html", "circuit/index.html"]) {
      if (existsSync(path.join(dir, f))) assert.ok(!rd2(dir, f).includes('href="/collection/"'), f + " still links to the unpublished page");
    }
    const hiddenDrafts = await loadDrafts(store);
    assert.equal(hiddenDrafts.content.pages.collection.published, false);
    const noopHidden = await publishSite({ store, drafts: hiddenDrafts, today: "2026-12-23" });
    assert.equal(noopHidden.ok, true);
    assert.deepEqual(noopHidden.changed, [], "unpublished tree is a fixpoint too");

    // 7. publishing it again (hidden from the menu) brings the page back without a menu entry
    const back = JSON.parse(JSON.stringify(hiddenDrafts));
    back.content.pages.collection = { ...back.content.pages.collection, published: true, menu: false };
    const re = await publishSite({ store, drafts: back, today: "2026-12-24" });
    assert.equal(re.ok, true, JSON.stringify(re.errors || []));
    assert.ok(re.changed.includes("collection/index.html"));
    assert.deepEqual(re.removed, []);
    assert.match(rd2(dir, "collection/index.html"), /Renamed Piece/);
    assert.match(rd2(dir, "index.html"), /href="\/collection\/"/, "landing CTA returns");
    const menuBack = rd2(dir, "index.html").slice(rd2(dir, "index.html").indexOf('<nav class="smenu"'), rd2(dir, "index.html").indexOf("</nav>", rd2(dir, "index.html").indexOf('<nav class="smenu"')));
    assert.ok(!menuBack.includes('href="/collection/"'), "menu stays off while Show in menu is unticked");
    assert.ok(rd2(dir, "sitemap.xml").includes("/collection/"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const rd2 = (dir, rel) => readFileSync(path.join(dir, rel), "utf8");

test("upload + publish through the HTTP handlers: upload commits the poster first, then publish accepts the new piece", async () => {
  const dir = tempSite();
  try {
    const env = envFor(dir);
    const cookie = await login(env);
    const up = await handleAdminUpload(
      adminReq(`${ORIGIN}/api/admin/upload`, { method: "POST", cookie, body: { kind: "piece-poster", slug: "new-reel-piece", data: b64(jpg()) } }),
      env,
    );
    assert.equal(up.status, 200);
    const upBody = await up.json();
    assert.equal(upBody.path, "/media/reels/web/new-reel-piece.jpg");
    assert.ok(existsSync(path.join(dir, "media/reels/web/new-reel-piece.jpg")));
    const upReel = await handleAdminUpload(
      adminReq(`${ORIGIN}/api/admin/upload`, { method: "POST", cookie, body: { kind: "piece-reel", slug: "new-reel-piece", data: b64(mp4()) } }),
      env,
    );
    assert.equal(upReel.status, 200);
    const upBig = await handleAdminUpload(
      adminReq(`${ORIGIN}/api/admin/upload`, { method: "POST", cookie, body: { kind: "piece-reel", slug: "new-reel-piece", data: "AAAA" } }),
      env,
    );
    assert.equal(upBig.status, 400, "garbage bytes are refused");
    const upCross = await handleAdminUpload(
      adminReq(`${ORIGIN}/api/admin/upload`, { method: "POST", cookie, sameOrigin: false, body: { kind: "piece-poster", slug: "new-reel-piece", data: b64(jpg()) } }),
      env,
    );
    assert.equal(upCross.status, 403);

    const store = createStore(env);
    const drafts = await loadDrafts(store);
    drafts.content.pages.collection = { ...drafts.content.pages.collection, published: true, menu: true };
    drafts.collection.pieces.push({
      id: "new-reel-piece", name: "New Reel Piece", category: "necklaces", categoryLabel: "Necklace", material: "18K gold plated stainless steel",
      summary: "New piece from Studio", details: ["Detail one"], care: "wipe with a soft, dry cloth.", video: "/media/reels/web/new-reel-piece.mp4",
      poster: "/media/reels/web/new-reel-piece.jpg", alt: "New piece", featured: true,
    });
    const pub = await handleAdminPublish(adminReq(`${ORIGIN}/api/admin/publish`, { method: "POST", cookie, body: drafts }), env);
    assert.equal(pub.status, 200, JSON.stringify(await pub.clone().json()));
    const body = await pub.json();
    assert.equal(body.ok, true);
    assert.ok(body.changed.includes("collection/index.html"));
    assert.deepEqual(body.removed, []);
    assert.match(rd2(dir, "collection/index.html"), /New Reel Piece/);
    assert.ok(!rd2(dir, "index.html").includes("class=\"piece-card\""), "the landing page has no piece cards to keep in sync");
    assert.match(rd2(dir, "data/collection.json"), /new-reel-piece/);

    // publish rejects unknown top-level draft keys and bad envelopes
    const bad = await handleAdminPublish(adminReq(`${ORIGIN}/api/admin/publish`, { method: "POST", cookie, body: { ...drafts, extra: 1 } }), env);
    assert.equal(bad.status, 400);
    const notJson = new Request(`${ORIGIN}/api/admin/publish`, { method: "POST", headers: { cookie, "x-jsj-admin": "1", origin: ORIGIN, "content-type": "application/json" }, body: "{nope" });
    assert.equal((await handleAdminPublish(notJson, env)).status, 400);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("latest post image upload + publish round trip", async () => {
  const dir = tempSite();
  try {
    const env = envFor(dir);
    const cookie = await login(env);
    const up = await handleAdminUpload(
      adminReq(`${ORIGIN}/api/admin/upload`, { method: "POST", cookie, body: { kind: "latest-image", slug: "latest-post", data: b64(webp()) } }),
      env,
    );
    assert.equal(up.status, 200);
    const body = await up.json();
    assert.equal(body.path, "/assets/latest/latest-post.webp");
    const store = createStore(env);
    const drafts = await loadDrafts(store);
    drafts.latest = { latest: { permalink: "https://www.facebook.com/jaysteeljewelry/posts/123", platform: "facebook", caption: "Weekend market", date: "2026-12-21T10:00:00Z", image: "/assets/latest/latest-post.webp", image_w: 1200, image_h: 1500 } };
    const homeBefore = rd2(dir, "index.html"), sitemapBefore = rd2(dir, "sitemap.xml");
    const res = await publishSite({ store, drafts, today: "2026-12-22" });
    assert.equal(res.ok, true, JSON.stringify(res.errors || []));
    assert.match(rd2(dir, "data\/latest_post.json"), /Weekend market/);
    assert.match(rd2(dir, "data\/latest_post.json"), /\/assets\/latest\/latest-post\.webp/);
    assert.equal(rd2(dir, "index.html"), homeBefore, "the landing page does not embed the post; its shell stays the same");
    assert.equal(rd2(dir, "sitemap.xml"), sitemapBefore, "a stored post dates no public page");
    assert.ok(existsSync(path.join(dir, "assets/latest/latest-post.webp")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ---------------- GitHub store with a mock API ---------------- */

test("GitHub store reads contents and commits one atomic tree on publish (mock API)", async () => {
  const calls = [];
  const headSha = "1".repeat(40);
  const treeSha = "2".repeat(40);
  const files = {
    "data/content.json": "{}",
    "index.html": "<html>old</html>",
  };
  const fetchImpl = async (url, init) => {
    const u = new URL(url);
    const method = init.method;
    calls.push({ method, path: u.pathname, search: u.search, body: init.body ? JSON.parse(init.body) : null, headers: init.headers });
    const p = u.pathname.replace(/^\/repos\/JaySteelJewelry\/jaysteeljewelry\.github\.io/, "");
    const ok = (data, status = 200) => new Response(data === null ? null : JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
    if (method === "GET" && p.startsWith("/contents/")) {
      const rel = decodeURIComponent(p.slice("/contents/".length));
      if (rel in files) return new Response(files[rel], { status: 200, headers: { "content-type": "application/vnd.github.raw" } });
      return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
    }
    if (method === "GET" && p === "/git/ref/heads/main") return ok({ object: { sha: headSha } });
    if (method === "GET" && p === `/git/commits/${headSha}`) return ok({ sha: headSha, tree: { sha: treeSha } });
    if (method === "POST" && p === "/git/blobs") {
      const sha = createHash("sha1").update(Buffer.from(init.body ? JSON.parse(init.body).content : "", "base64")).digest("hex");
      return ok({ sha }, 201);
    }
    if (method === "POST" && p === "/git/trees") return ok({ sha: "3".repeat(40) }, 201);
    if (method === "POST" && p === "/git/commits") return ok({ sha: "4".repeat(40) }, 201);
    if (method === "PATCH" && p === "/git/refs/heads/main") return ok({ ref: "refs/heads/main", object: { sha: "4".repeat(40) } });
    return ok({ message: "unexpected " + method + " " + p }, 500);
  };

  const env = {
    ADMIN_PASSWORD_HASH: hashPassword("studio test password"),
    ADMIN_SESSION_SECRET: randomBytes(32).toString("hex"),
    GITHUB_CONTENT_TOKEN: "ghp_test_token",
    ADMIN_FETCH: fetchImpl,
  };
  const store = createStore(env);
  assert.equal(store.mode, "github");
  assert.equal(store.label, "JaySteelJewelry/jaysteeljewelry.github.io@main");

  const read = await store.readFiles(["data/content.json", "data/latest_post.json"]);
  assert.equal(read["data/content.json"], "{}");
  assert.equal(read["data/latest_post.json"], null, "missing file reads as null");
  const getCall = calls.find((c) => c.method === "GET" && c.path.includes("/contents/"));
  assert.equal(getCall.headers.authorization, "Bearer ghp_test_token");
  assert.match(getCall.path, /\/contents\/data\/content\.json$/);
  assert.equal(getCall.search, "?ref=main");

  calls.length = 0;
  // A null value deletes the path (unpublished page): tree entry with sha: null, no blob uploaded.
  const res = await store.writeFiles({ "index.html": "<html>new</html>", "data/content.json": '{"v":1}', "collection/index.html": null }, "Update site content from Studio");
  assert.equal(res.commit, "4".repeat(40));
  assert.equal(res.url, `https://github.com/JaySteelJewelry/jaysteeljewelry.github.io/commit/${"4".repeat(40)}`);
  assert.deepEqual(res.written, ["index.html", "data/content.json"]);
  assert.deepEqual(res.removed, ["collection/index.html"]);
  const order = calls.map((c) => `${c.method} ${c.path.replace(/^\/repos\/[^/]+\/[^/]+/, "")}`);
  assert.deepEqual(order.slice(0, 2), ["GET /git/ref/heads/main", `GET /git/commits/${headSha}`]);
  assert.equal(calls.filter((c) => c.path.endsWith("/git/blobs")).length, 2, "one blob per written file, none for a deletion");
  const treeCall = calls.find((c) => c.path.endsWith("/git/trees"));
  assert.equal(treeCall.body.base_tree, treeSha);
  assert.equal(treeCall.body.tree.length, 3);
  assert.ok(treeCall.body.tree.every((t) => t.mode === "100644" && t.type === "blob"));
  assert.deepEqual(treeCall.body.tree.find((t) => t.path === "collection/index.html"), { path: "collection/index.html", mode: "100644", type: "blob", sha: null });
  const commitCall = calls.find((c) => c.path.endsWith("/git/commits") && c.method === "POST");
  assert.equal(commitCall.body.parents[0], headSha);
  assert.equal(commitCall.body.message, "Update site content from Studio");
  const patch = calls.find((c) => c.method === "PATCH");
  assert.equal(patch.body.force, false, "never force-pushes");
  assert.equal(patch.body.sha, "4".repeat(40));

  // a moved branch is reported as a conflict, not retried with force
  const conflictFetch = async (url, init) => {
    const p = new URL(url).pathname.replace(/^\/repos\/[^/]+\/[^/]+/, "");
    const ok = (data) => new Response(JSON.stringify(data), { status: 200 });
    if (init.method === "GET" && p === "/git/ref/heads/main") return ok({ object: { sha: headSha } });
    if (init.method === "GET" && p === `/git/commits/${headSha}`) return ok({ sha: headSha, tree: { sha: treeSha } });
    if (init.method === "POST" && p === "/git/blobs") return ok({ sha: "a".repeat(40) });
    if (init.method === "POST" && p === "/git/trees") return ok({ sha: "b".repeat(40) });
    if (init.method === "POST" && p === "/git/commits") return ok({ sha: "c".repeat(40) });
    if (init.method === "PATCH") return new Response(JSON.stringify({ message: "Update is not a fast forward" }), { status: 422 });
    return new Response("{}", { status: 500 });
  };
  const store2 = createStore({ ...env, ADMIN_FETCH: conflictFetch });
  await assert.rejects(() => store2.writeFiles({ "index.html": "x" }, "msg"), (e) => e.code === "publish_conflict");

  // unsafe paths never reach the API
  await assert.rejects(() => store.writeFiles({ "../outside": "x" }, "msg"), /unsafe_path|publish_conflict/);
  await assert.rejects(() => store.readFiles(["../secret"]), /unsafe_path/);
});

test("GitHub publish path works end-to-end through publishSite with mocked reads (no writes when unchanged)", async () => {
  const c = committed();
  const baseFiles = {
    ...Object.fromEntries(TEMPLATES.map((t) => [t, rd(t)])),
    ...Object.fromEntries(PAGES.filter((p) => existsSync(path.join(R, p))).map((p) => [p, rd(p)])),
    ...Object.fromEntries(DATA_FILES.map((f) => [f, rd(f)])),
    ...Object.fromEntries(baseCollection().pieces.flatMap((p) => [p.poster.slice(1), p.video.slice(1)]).map((rel) => [rel, "binary"])),
  };
  const calls = [];
  const headSha = "5".repeat(40);
  const fetchImpl = async (url, init) => {
    const u = new URL(url);
    calls.push({ method: init.method, path: u.pathname, body: init.body ? JSON.parse(init.body) : null });
    const p = u.pathname.replace(/^\/repos\/JaySteelJewelry\/jaysteeljewelry\.github\.io/, "");
    const ok = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
    if (init.method === "GET" && p.startsWith("/contents/")) {
      const rel = decodeURIComponent(p.slice("/contents/".length).split("?")[0]);
      if (rel in baseFiles) return new Response(baseFiles[rel], { status: 200 });
      return new Response("{}", { status: 404 });
    }
    if (init.method === "GET" && p === "/git/ref/heads/main") return ok({ object: { sha: headSha } });
    if (init.method === "GET" && p === `/git/commits/${headSha}`) return ok({ sha: headSha, tree: { sha: "6".repeat(40) } });
    if (init.method === "POST" && p === "/git/blobs") return ok({ sha: "7".repeat(40) }, 201);
    if (init.method === "POST" && p === "/git/trees") return ok({ sha: "8".repeat(40) }, 201);
    if (init.method === "POST" && p === "/git/commits") return ok({ sha: "9".repeat(40) }, 201);
    if (init.method === "PATCH" && p === "/git/refs/heads/main") return ok({ object: { sha: "9".repeat(40) } });
    return ok({ message: "unexpected" }, 500);
  };
  // The committed feed already carries managedBy: studio (as it does after the first Studio publish).
  const adopted = prepareEvents({ events: c.events, approved: c.approved, currentEvents: c.events });
  assert.equal(adopted.ok, true);
  baseFiles["data/events.json"] = JSON.stringify(adopted.events, null, 2) + "\n";
  const store = createStore({ GITHUB_CONTENT_TOKEN: "t", ADMIN_FETCH: fetchImpl });
  const drafts = { content: c.content, collection: c.collection, events: c.events, approved: c.approved, latest: c.latest };

  const noop = await publishSite({ store, drafts });
  assert.equal(noop.ok, true, JSON.stringify(noop.errors || []));
  assert.deepEqual(noop.changed, []);
  assert.equal(calls.some((x) => x.method !== "GET"), false, "no writes for an unchanged site");

  calls.length = 0;
  const edited = JSON.parse(JSON.stringify(drafts));
  edited.content.site.footerBlurb = "A freshly edited footer blurb for every page.";
  edited.content.pages.collection = { ...edited.content.pages.collection, published: true, menu: true };
  const res = await publishSite({ store, drafts: edited, today: "2026-12-22" });
  assert.equal(res.ok, true, JSON.stringify(res.errors || []));
  assert.equal(res.mode, "github");
  assert.equal(res.commit, "9".repeat(40));
  assert.deepEqual(res.removed, []);
  assert.ok(res.changed.includes("index.html"));
  assert.ok(res.changed.includes("collection/index.html"));
  assert.ok(res.changed.includes("data/content.json"));
  const writes = calls.filter((x) => x.method === "POST" || x.method === "PATCH");
  assert.equal(writes.filter((x) => x.path.endsWith("/git/blobs")).length, res.changed.length, "only changed files become blobs");
  assert.equal(writes.filter((x) => x.path.endsWith("/git/commits")).length, 1, "one commit");
  assert.equal(writes.filter((x) => x.method === "PATCH").length, 1, "one ref update");
  const treeCall = writes.find((x) => x.path.endsWith("/git/trees"));
  assert.ok(treeCall.body.tree.every((t) => res.changed.includes(t.path)));

  // The mock store is stateless: copy what the last publish wrote into baseFiles so the next read sees it.
  const afterEdit = renderSite({ pages: templates(), content: edited.content, collection: edited.collection, events: adopted.events, approved: edited.approved, latest: edited.latest });
  for (const rel of res.changed) baseFiles[rel] = afterEdit[rel];

  // Unpublishing the collection deletes its public file in the same atomic commit (tree entry sha: null).
  calls.length = 0;
  const hidden = JSON.parse(JSON.stringify(edited));
  hidden.content.pages.collection = { ...hidden.content.pages.collection, published: false, menu: false };
  const res2 = await publishSite({ store, drafts: hidden, today: "2026-12-23" });
  assert.equal(res2.ok, true, JSON.stringify(res2.errors || []));
  assert.deepEqual(res2.removed, ["collection/index.html"]);
  assert.ok(res2.changed.includes("collection/index.html"));
  const w2 = calls.filter((x) => x.method === "POST" || x.method === "PATCH");
  assert.equal(w2.filter((x) => x.path.endsWith("/git/blobs")).length, res2.changed.length - 1, "no blob for the deleted page file");
  const t2 = w2.find((x) => x.path.endsWith("/git/trees")).body.tree;
  assert.deepEqual(t2.find((t) => t.path === "collection/index.html"), { path: "collection/index.html", mode: "100644", type: "blob", sha: null });
});

test("admin UI is self-contained: CSP lock, no inline script/style, no external resources, versioned assets", () => {
  const html = rd("admin/index.html");
  const m = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/);
  assert.ok(m, "CSP meta");
  const csp = m[1];
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /style-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /form-action 'none'/);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)/i, "no inline script");
  assert.doesNotMatch(html, /\sstyle="/i, "no inline style attribute");
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "no inline handlers");
  const refs = [...html.matchAll(/(?:href|src)="(\/[^"]+)"/g)].map((x) => x[1]);
  for (const ref of refs) {
    assert.doesNotMatch(ref, /^\/\//, `no protocol-relative URL: ${ref}`);
    if (/\.(css|js)(\?|$)/.test(ref)) assert.match(ref, /\?v=[0-9a-f]{8}$/, `versioned asset: ${ref}`);
  }
  assert.match(html, /\/admin\/admin\.css\?v=[0-9a-f]{8}/);
  assert.match(html, /\/admin\/admin\.js\?v=[0-9a-f]{8}/);
  const js = rd("admin/admin.js");
  assert.doesNotMatch(js, /\.innerHTML\b/, "admin.js builds DOM without innerHTML");
  assert.doesNotMatch(js, /document\.write|eval\(|new Function/);
  assert.doesNotMatch(js, /https?:\/\//, "no hard-coded endpoints in admin.js: the API is same-origin only");
  // every path admin.js navigates to stays on this origin
  for (const m of js.matchAll(/api\("([^"]+)"/g)) assert.match(m[1], /^\/api\/admin\//);
  assert.match(rd("robots.txt"), /Disallow: \/admin\//);
  // the admin page never ships secrets or default passwords (env var names in help text are fine)
  assert.doesNotMatch(js, /scrypt\$|ghp_|github_pat_/);
  assert.doesNotMatch(js, /(?:password|passphrase)\s*[:=]\s*["'][^"']{4,}["']/i);
});

test("every /api/admin route has a Vercel wrapper and a Netlify v2 adapter", () => {
  for (const name of ["session", "state", "publish", "upload"]) {
    const vercel = rd(`api/admin/${name}.mjs`);
    assert.match(vercel, /toNodeHandler/);
    assert.match(vercel, /bodyParser: false/);
    const netlify = rd(`netlify/functions/admin-${name}.mjs`);
    assert.match(netlify, new RegExp(`path: "/api/admin/${name}"`));
  }
  const dev = rd("server/dev.mjs");
  for (const name of ["session", "state", "publish", "upload"]) assert.match(dev, new RegExp(`/api/admin/${name}`));
  assert.match(dev, /\.env\.local/);
  assert.match(rd(".env.example"), /ADMIN_PASSWORD_HASH/);
  assert.match(rd(".env.example"), /GITHUB_CONTENT_TOKEN/);
});

test("Studio-managed feeds are respected by the upstream sync and the freshness check", async () => {
  const { assess, compareSource } = await import("../scripts/freshness.mjs");
  const feed = { ...baseEvents(), updated: "2026-10-01", managedBy: "studio" };
  const ics = rd("season.ics");
  const rep = assess({ feed, ics, approved: baseApproved(), post: { latest: null }, today: "2026-12-22", source: null });
  const joined = rep.warnings.join("\n");
  assert.match(joined, /last edited in Studio/);
  assert.doesNotMatch(joined, /daily sync|may be frozen|run npm run sync/);
  // non-Studio feeds keep the old wording
  const plain = assess({ feed: { ...baseEvents(), updated: "2026-10-01" }, ics, approved: baseApproved(), post: { latest: null }, today: "2026-12-22", source: null });
  assert.match(plain.warnings.join("\n"), /nothing has compared it to upstream/);
  // the sync script checks for managedBy before fetching upstream
  const syncSrc = rd("scripts/sync-events.mjs");
  assert.match(syncSrc, /managedBy === "studio"/);
  assert.match(syncSrc, /--force/);
  assert.match(rd("scripts/feed-projection.mjs"), /"managedBy"/);
});

test("no secrets are committed anywhere in the repo", () => {
  const suspicious = /scrypt\$16384\$8\$1\$[A-Za-z0-9_-]{16,}\$[A-Za-z0-9_-]{30,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{20,}/;
  const skip = new Set([".git", "artifacts", "node_modules", ".tmp"]);
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (skip.has(ent.name)) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (/\.(mjs|js|json|html|css|md|txt|toml|yml|yaml)$/.test(ent.name) && !full.includes(`${path.sep}test${path.sep}`)) {
        const text = readFileSync(full, "utf8");
        assert.doesNotMatch(text, suspicious, full);
      }
    }
  };
  walk(R);
});
