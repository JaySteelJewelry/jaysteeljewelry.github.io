// node --test test/collection.test.mjs — the flagship collection, the market hub, privacy, and the shared pickPast helper.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";

const R = new URL("..", import.meta.url).pathname;
const rd = (f) => readFileSync(R + f, "utf8");
const core = createRequire(import.meta.url)(R + "assets/events-core.js");
const markets = createRequire(import.meta.url)(R + "assets/markets.js");
const collection = JSON.parse(rd("data/collection.json"));
const page = rd("collection/index.html");
const marketsHtml = rd("markets/index.html");
const privacy = rd("privacy/index.html");

const BRAND_BAD = /hand[\s-]?made|wholesale|square|href="(tel|sms):|323[\s.-]?2898|secret woods|32216|hyatt place|park street/i;

test("collection source of truth: six real pieces, no prices, every reel and poster ships", () => {
  assert.match(collection.updated, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(collection.forSaleOnline, false);
  assert.equal(collection.pieces.length, 6);
  const ids = new Set();
  for (const p of collection.pieces) {
    assert.ok(p.id && !ids.has(p.id), "unique id: " + p.id); ids.add(p.id);
    assert.ok(p.name && p.category && p.material && p.summary && p.alt, p.id + " copy");
    assert.ok(Array.isArray(p.details) && p.details.length >= 2, p.id + " details");
    assert.ok(existsSync(R + p.video.slice(1)), p.id + " video missing");
    assert.ok(existsSync(R + p.poster.slice(1)), p.id + " poster missing");
    assert.match(p.video, /^\/media\/reels\/web\/[a-z0-9-]+\.mp4$/);
    assert.match(p.poster, /^\/media\/reels\/web\/[a-z0-9-]+\.jpg$/);
  }
  assert.doesNotMatch(JSON.stringify(collection), /"price"|"priceCents"|"sku"|"cart"|"checkout"/i, "lookbook only: no commerce fields");
});

test("collection page renders all six pieces statically, with filters, reels, care and mailto inquiry", () => {
  for (const p of collection.pieces) {
    assert.match(page, new RegExp(`<article[^>]*id="${p.id}"[^>]*data-category="${p.category}"`), p.id + " card");
    assert.match(page, new RegExp(`poster="${p.poster}"`), p.id + " poster");
    assert.match(page, new RegExp(`src="${p.video}"`), p.id + " video");
    assert.match(page, new RegExp(p.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), p.id + " name on page");
  }
  // All cards visible without JavaScript; the filter bar is enabled by catalog.js only.
  assert.match(page, /<div class="filters" id="piece-filters"[^>]*hidden>/);
  assert.match(rd("assets/catalog.js"), /bar\.hidden = false/);
  assert.match(rd("assets/catalog.js"), /aria-pressed/);
  // Reels are quiet: poster first, muted, no controls, no autoplay.
  const videos = page.match(/<video\b[^>]*>/g) || [];
  assert.equal(videos.length, 6, "one reel per piece");
  for (const v of videos) {
    assert.match(v, /\bmuted\b/); assert.match(v, /\bloop\b/); assert.match(v, /\bplaysinline\b/);
    assert.match(v, /preload="none"/); assert.match(v, /data-reel/);
    assert.doesNotMatch(v, /\bautoplay\b|\bcontrols\b/);
  }
  assert.match(page, /<details class="piece-card__more">/);
  assert.match(page, /Care:/);
  assert.ok((page.match(/href="mailto:jaysteeljewelry@gmail\.com\?subject=/g) || []).length >= 6, "per-piece inquiry");
  assert.match(page, /href="\/markets\/"/);
  assert.match(page, /href="\/privacy\/"/);
});

test("collection page: no prices, cart, checkout or Buy buttons; brand and CSP rules hold", () => {
  assert.doesNotMatch(page, />\s*Buy\b|\bAdd to cart\b|\$\d|checkout\.js|shop\.js/i);
  assert.equal((page.match(/id="smenu"/g) || []).length, 1);
  assert.equal((page.match(/href="\/circuit\/"/g) || []).length, 1);
  const local = rd("assets/catalog.js") + rd("assets/reels.js");
  assert.doesNotMatch(page + local + JSON.stringify(collection), BRAND_BAD);
  assert.doesNotMatch(page + local, /innerHTML/);
  // Reels never autoplay under reduced motion or Save-Data, and pause off-screen.
  assert.match(local, /prefers-reduced-motion: reduce/);
  assert.match(local, /saveData/);
  assert.match(local, /IntersectionObserver/);
  assert.match(local, /visibilitychange/);
});

test("markets hub: next stop, upcoming, archive and notify all mount; off-season is a first-class state", () => {
  for (const id of ["next-market", "season-updated", "upcoming-list", "upcoming-empty", "archive", "archive-title", "archive-note", "past-list", "past-count", "notify"]) {
    assert.match(marketsHtml, new RegExp(`id="${id}"`), "missing #" + id);
  }
  assert.match(marketsHtml, /<form class="su__form" id="sform" data-source="markets" novalidate>/);
  assert.match(marketsHtml, /<link rel="alternate" type="text\/calendar"[^>]*href="\/season\.ics"/);
  assert.match(marketsHtml, /class="cal-sub__b" href="webcal:\/\/jaysteeljewelry\.github\.io\/season\.ics"/);
  assert.match(marketsHtml, /href="\/season\.ics"[^>]*download="jay-steel-season\.ics"/);
  assert.match(marketsHtml, /href="\/privacy\/"/);
  const scripts = ["/assets/events-core.js", "/assets/markets.js", "/assets/subscribe.js", "/assets/steel-nav.js", "/ptr.js"];
  let last = -1;
  for (const s of scripts) { const i = marketsHtml.indexOf('<script src="' + s); assert.ok(i > last, "script order: " + s); last = i; }
  assert.equal((marketsHtml.match(/href="\/circuit\/"/g) || []).length, 1, "Circuit stays a menu link");
  // Off-season wording lives in the page script, not in a hard-coded assumption that a date is ahead.
  const js = rd("assets/markets.js");
  assert.match(js, /season has wrapped/);
  assert.match(js, /New dates are coming soon/);
  assert.match(js, /seasonView/);
  assert.doesNotMatch(js, /innerHTML/);
  assert.doesNotMatch(marketsHtml + js + rd("assets/reels.js") + rd("assets/subscribe.js"), BRAND_BAD);
  // The live feed has no public stops ahead as of Dec 21, 2026 — this is the real state the hub must render.
  const live = JSON.parse(rd("data/events.json"));
  const approved = JSON.parse(rd("data/approved_events.json"));
  const view = markets.seasonView(live, approved, { date: "2026-12-21", time: "12:00" });
  assert.equal(view.upcoming.length, 0);
  assert.ok(view.past.length >= 5, "the 2026 archive has stops");
  assert.equal(view.seasonYear, "2026");
});

test("privacy page: plain-English data policy, unsubscribe path, accessibility, no trackers", () => {
  assert.match(privacy, /Privacy &amp; accessibility/);
  assert.match(privacy, /Last updated: December 21, 2026/);
  assert.match(privacy, /What we collect/);
  assert.match(privacy, /Cookies and tracking/);
  assert.match(privacy, /WCAG 2\.2 AA/);
  assert.match(privacy, /id="unsubscribe"/);
  assert.match(privacy, /mailto:jaysteeljewelry@gmail\.com\?subject=Remove%20me%20from%20the%20JAY%20STEEL%20list/);
  assert.match(privacy, /href="\/#contact"/);
  assert.doesNotMatch(privacy, /google-analytics|googletagmanager|facebook\.net|doubleclick|hotjar|segment\./i);
  assert.equal((privacy.match(/id="smenu"/g) || []).length, 1);
  for (const href of ["/", "/collection/", "/markets/", "/#contact", "/#faq", "#unsubscribe", "/links/", "/privacy/"]) assert.ok(privacy.includes('href="' + href + '"'), "missing link " + href);
  assert.doesNotMatch(privacy, BRAND_BAD);
});

test("pickPast: past public stops, newest first, same exclusions and end-time boundary as pickEvents", () => {
  const data = { events: [
    { id: "old", name: "Old Market", status: "booked", paid: true, date: "2026-10-18", start: "10:00", end: "14:00", venue: "A", address: "Jacksonville, FL" },
    { id: "today-over", name: "Morning Market", status: "booked", paid: true, date: "2026-12-21", start: "08:00", end: "11:00", venue: "B", address: "Jacksonville, FL" },
    { id: "today-live", name: "Afternoon Market", status: "booked", paid: true, date: "2026-12-21", start: "11:00", end: "18:00", venue: "C", address: "Jacksonville, FL" },
    { id: "future", name: "Next Year", status: "booked", paid: true, date: "2027-01-16", venue: "D", address: "Jacksonville, FL" },
    { id: "multi", name: "Two Day", status: "booked", paid: true, date: "2026-12-19", endDate: "2026-12-20", venue: "E", address: "Jacksonville, FL" },
    { id: "unpaid", name: "Unpaid", status: "booked", date: "2026-11-01", venue: "F", address: "Jacksonville, FL" },
    { id: "hyatt-x", name: "Hyatt Place thing", status: "booked", paid: true, date: "2026-11-02", venue: "Hyatt Place", address: "Jacksonville, FL" },
    { id: "park-street-2026-11-07", name: "Park Street Market", status: "booked", paid: true, date: "2026-11-07", venue: "X", address: "Jacksonville, FL" },
    { id: "pending", name: "Pending", status: "pending", date: "2026-11-03", venue: "G", address: "Jacksonville, FL" },
  ] };
  const NOW = { date: "2026-12-21", time: "12:00" };
  assert.deepEqual(core.pickPast(data, NOW, null).map((e) => e.id), ["today-over", "multi", "old"]);
  assert.deepEqual(core.pickPast(data, NOW, null, 2).map((e) => e.id), ["today-over", "multi"]);
  assert.deepEqual(core.pickPast(data, { date: "2026-12-21", time: "11:00" }, null).map((e) => e.id), ["today-over", "multi", "old"], "an 11:00 end is over at 11:00, a stop ending at 18:00 is still live");
  assert.ok(!core.pickPast(data, NOW, null).some((e) => e.id === "today-live" || e.id === "future"), "today's live stop and the future stay out of the archive");
  assert.deepEqual(core.pickPast(null, NOW, null), []);
  // The live feed: all nine public 2026 stops are behind us on Dec 21, and the newest is the Dec 13 market.
  const live = core.pickPast(core.usableEvents(JSON.parse(rd("data/events.json"))), NOW, JSON.parse(rd("data/approved_events.json")), 0);
  assert.equal(live.length, 9);
  assert.equal(live[0].date, "2026-12-13");
  assert.ok(live[0].date >= live[live.length - 1].date, "newest first");
  assert.ok(live.every((e) => core.place(e) && !/\d{3,}/.test(core.place(e))), "venue + city only");
});

test("markets helpers: maps search uses venue + city, countdown counts days, season split follows the clock", () => {
  const e = { id: "a", name: "Riverside Fall Market (JBC)", status: "booked", paid: true, date: "2026-12-27", start: "11:00", end: "15:00", venue: "Riverside Artist Square (under the bridge)", address: "725 Riverside Ave, Jacksonville, FL 32204" };
  const url = markets.mapsURL(e);
  assert.match(url, /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=/);
  assert.match(decodeURIComponent(url), /Riverside Artist Square/);
  assert.doesNotMatch(decodeURIComponent(url), /725|Riverside Ave|32204/);
  assert.equal(markets.countdownLabel({ date: "2026-12-21", time: "09:00" }, e), "In 6 days");
  assert.equal(markets.countdownLabel({ date: "2026-12-26", time: "09:00" }, e), "Tomorrow");
  assert.equal(markets.countdownLabel({ date: "2026-12-27", time: "09:00" }, e), "Today");
  const view = markets.seasonView({ updated: "2026-11-09", events: [e] }, { ids: ["a"] }, { date: "2026-12-21", time: "09:00" });
  assert.deepEqual(view.upcoming.map((x) => x.id), ["a"]);
  assert.deepEqual(view.past, []);
  assert.equal(view.updated, "2026-11-09");
  assert.match(markets.buildICS(e), /^BEGIN:VCALENDAR\r\n/);
});

test("new pages: CSP, theme and asset references are self-hosted", () => {
  for (const [f, s] of [["collection/index.html", page], ["markets/index.html", marketsHtml], ["privacy/index.html", privacy]]) {
    assert.match(s, /<meta http-equiv="Content-Security-Policy"/, f);
    assert.match(s, /default-src 'self'/, f);
    assert.match(s, /<html lang="en" data-theme="dark">/, f);
    assert.match(s, /<link rel="canonical" href="https:\/\/jaysteeljewelry\.github\.io\//, f);
    assert.match(s, /property="og:image" content="https:\/\/jaysteeljewelry\.github\.io\/assets\/og-steel\.jpg"/, f);
    for (const m of s.matchAll(/(?:src|href)="(\/[^"?#]+)/g)) {
      const p = m[1];
      if (p === "/" || p === "/jaysteel-market-logistics-app/") continue;
      assert.ok(existsSync(R + p.slice(1)), f + ": missing " + p);
    }
    assert.doesNotMatch(s, /<script[^>]+src="https?:/i, f + ": third-party script");
    assert.doesNotMatch(s, /<script(?![^>]*\ssrc=)[^>]*>/i, f + ": inline script");
  }
});
