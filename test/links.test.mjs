// node --test test/links.test.mjs — the landing page at / (the link-in-bio content moved from /links/).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { rd, has, docs, renderAll, allVisible, clone, escHtml, localRefs, R } from "./helpers.mjs";

const core = createRequire(import.meta.url)(R + "assets/events-core.js");
const cal = createRequire(import.meta.url)(R + "assets/landing.js");
const css = rd("assets/landing.css");
const js = rd("assets/landing.js");
const init = rd("assets/theme-init.js");
const d = docs();
const c = allVisible(d.content);
const out = renderAll();
const html = out["index.html"];
const all = [html, css, js, init].join("\n");

const NOW = { date: "2026-10-25", time: "12:00" };
const FIX = { events: [
  { id: "shop-small-hyatt-2026-11-22", name: "Shop Small Business @ Hyatt Place", status: "booked", date: "2026-11-22", venue: "Hyatt Place", address: "4742 Town Center Pkwy, Jacksonville, FL" },
  { id: "x-hyatt", name: "Holiday Market", status: "approved", date: "2026-12-01", venue: "Hyatt Place Town Center", address: "Jacksonville, FL" },
  { id: "park-2026-11-07", name: "Park Street Market", status: "booked", date: "2026-11-07", start: "10:00", end: "16:00", venue: "Park Street Market", address: "2761 Park St, Jacksonville, FL" },
  { id: "unf-2026-10-28", name: "UNF Tabling w/ Kathy", status: "booked", date: "2026-10-28", start: "08:00", end: "16:00", venue: "University of North Florida", address: "1 UNF Dr, Jacksonville, FL 32224" },
  { id: "oak-2026-12-05", name: "Oakleaf Christmas Parade Vendor Market", status: "approved", date: "2026-12-05", venue: "Oakleaf Plantation Clocktower Roundabout", address: "Oakleaf Plantation Clocktower Roundabout, Orange Park, FL" },
  { id: "p1", name: "Pending Bazaar", status: "pending", date: "2026-11-10", venue: "X", address: "Jacksonville, FL" },
  { id: "p2", name: "Conditional Market", status: "conditional", date: "2026-11-11", venue: "X", address: "Jacksonville, FL" },
  { id: "p3", name: "Declined Pop Up", status: "declined", date: "2026-11-12", venue: "X", address: "Jacksonville, FL" },
  { id: "p4", name: "Agreement Market", status: "agreement", date: "2026-11-13", venue: "X", address: "Jacksonville, FL" },
  { id: "old", name: "Past Market", status: "booked", date: "2026-10-18", venue: "X", address: "Jacksonville, FL" },
  { id: "today-over", name: "Morning Market", status: "booked", date: "2026-10-25", start: "08:00", end: "11:00", venue: "X", address: "Jacksonville, FL" },
] };
const ALL = { ids: FIX.events.map((e) => e.id) };

test("/links/ is gone: no page directory and nothing links to it", () => {
  assert.equal(has("links"), false, "the /links/ directory is removed");
  assert.equal(has("links/index.html"), false, "the /links/ page is removed");
  assert.equal(has("assets/landing.js"), true);
  assert.equal(has("assets/share.js"), true);
  for (const f of Object.keys(out)) {
    if (typeof out[f] === "string") assert.ok(!out[f].includes("/links/"), f + " mentions /links/");
  }
  assert.doesNotMatch(js + css + rd("assets/share.js"), /\/links\//);
  assert.doesNotMatch(js, /links\.js|share\.js/);
});

test("no \"Market Day\" and no app chrome anywhere on the landing page", () => {
  assert.doesNotMatch(all, /market\s*day/i);
  for (const w of ["Edit markets", "Manage the app", ">Today<", ">Markets<", ">Money<"]) assert.ok(!html.includes(w), "found " + w);
});

test("brand rules: never \"handmade\", no \"wholesale\", no tel:/sms:, no phone number, no home address", () => {
  assert.doesNotMatch(all, /hand[\s-]?made/i);
  assert.doesNotMatch(all, /wholesale/i);
  assert.doesNotMatch(html, /href="(tel|sms):/i);
  assert.doesNotMatch(all, /323[\s.-]?2898/);
  assert.doesNotMatch(all, /secret woods|32216/i);
  assert.doesNotMatch(html, /hyatt place|park street/i);
});

test("every social link is https, real, and never the Ibsla page", () => {
  const hrefs = [...html.matchAll(/href="(https?:[^"]+)"/g)].map((m) => m[1]).filter((u) => !/jaysteeljewelry\.github\.io/.test(u));
  const socials = hrefs.filter((u) => /instagram|tiktok|facebook|threads|x\.com|pinterest|youtube/.test(u));
  const landing = c.site.socials.filter((s) => s.landing && s.url);
  assert.ok(socials.length >= landing.length, "expected at least " + landing.length + " socials, got " + socials.length);
  for (const u of hrefs) { assert.match(u, /^https:\/\//, u); assert.doesNotMatch(u, /110981715366964|ibsla/i, u); }
  assert.doesNotMatch(all, /square/i);
  assert.doesNotMatch(html, /href="\/shop/);
  assert.ok(html.includes("mailto:" + c.site.email));
  for (const m of html.matchAll(/<a [^>]*target="_blank"[^>]*>/g)) assert.match(m[0], /rel="noopener/, m[0]);
});

test("calendar never shows Hyatt Place, only confirmed future dates, sorted", () => {
  const ev = cal.pickEvents(FIX, NOW, ALL);
  assert.deepEqual(ev.map((e) => e.id), ["unf-2026-10-28", "park-2026-11-07", "oak-2026-12-05"]);
  assert.ok(ev.every((e) => !/hyatt/i.test(JSON.stringify(e))));
  assert.deepEqual(cal.SHOW_STATUSES, ["booked", "approved", "confirmed", "accepted"]);
  assert.deepEqual(cal.pickEvents({ events: [] }, NOW), []);
  assert.deepEqual(cal.pickEvents(null, NOW), []);
});

test("cards show venue + city, never a street address; internal notes stripped from names", () => {
  const [unf, park, oak] = cal.pickEvents(FIX, NOW, ALL);
  assert.equal(cal.displayName(unf.name), "UNF Tabling");
  assert.equal(cal.place(unf), "University of North Florida · Jacksonville, FL");
  assert.equal(cal.place(park), "Jacksonville, FL");
  assert.equal(cal.place(oak), "Oakleaf Plantation Clocktower Roundabout · Orange Park, FL");
  assert.equal(cal.hours(park), "10 AM – 4 PM");
  for (const e of [unf, park, oak]) { assert.doesNotMatch(cal.place(e), /\d/); assert.doesNotMatch(cal.place(e, ", "), /\d/); }
});

test("add-to-calendar .ics is valid and address-free; links point at the landing page", () => {
  const [unf, park] = cal.pickEvents(FIX, NOW, ALL);
  const ics = cal.buildICS(park);
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/); assert.match(ics, /END:VCALENDAR\r\n$/);
  assert.match(ics, /DTSTART;TZID=America\/New_York:20261107T100000/);
  assert.match(ics, /DTEND;TZID=America\/New_York:20261107T160000/);
  assert.match(ics, /SUMMARY:JAY STEEL JEWELRY at Park Street Market/);
  assert.doesNotMatch(ics, /\b2761\b|Park St,/);
  assert.doesNotMatch(cal.buildICS(unf), /1 UNF Dr|\b32224\b|Kathy/);
  const flat = ics.replace(/\r\n[ \t]/g, "");
  assert.doesNotMatch(flat, /jaysteeljewelry\.github\.io\/links\//);
  assert.match(flat, /URL:https:\/\/jaysteeljewelry\.github\.io\//);
  const allDay = cal.buildICS({ id: "a", name: "A", status: "booked", date: "2026-11-03", venue: "V", address: "Jacksonville, FL" });
  assert.match(allDay, /DTSTART;VALUE=DATE:20261103\r\nDTEND;VALUE=DATE:20261104/);
  assert.match(cal.googleURL(park), /^https:\/\/calendar\.google\.com\/calendar\/render\?action=TEMPLATE/);
  assert.equal(core.LINKS_PAGE, "https://jaysteeljewelry.github.io/");
});

test("shell: title, viewport, OG image, local assets exist, no innerHTML", () => {
  assert.equal(html.match(/<title>([\s\S]*?)<\/title>/)[1], escHtml(c.pages.home.meta.title));
  assert.match(html, /name="viewport" content="width=device-width/);
  assert.match(html, /<link rel="canonical" href="https:\/\/jaysteeljewelry\.github\.io\/">/);
  // The whole season is subscribable, and the page that lists the dates offers it.
  assert.match(html, /<link rel="alternate" type="text\/calendar"[^>]*href="\/season\.ics"/);
  assert.match(html, /href="\/season\.ics"/);
  assert.match(html, /href="webcal:\/\/jaysteeljewelry\.github\.io\/season\.ics"/);
  assert.match(html, /href="https:\/\/calendar\.google\.com\/calendar\/render\?cid=webcal%3A%2F%2Fjaysteeljewelry\.github\.io%2Fseason\.ics"/);
  assert.match(html, /href="\/season\.ics"[^>]*download="jay-steel-season\.ics"/);
  assert.match(css, /\.subs\b/);
  assert.match(css, /\.subs__row\{/);
  assert.match(html, /property="og:image" content="https:\/\/jaysteeljewelry\.github\.io\/assets\/og-steel\.jpg"/);
  for (const p of localRefs(html)) assert.ok(has(p.slice(1)), "missing " + p);
  for (const m of html.matchAll(/(?:src|href)="([a-z][\w.-]+\.(?:js|css))/g)) assert.ok(has(m[1]), "missing " + m[1]);
  assert.doesNotMatch(js, /innerHTML/);
  assert.match(css, /\[hidden\]\{display:none!important\}/);
});

test("approval gate: empty approved list shows no events; only approved ids show", () => {
  assert.deepEqual(cal.pickEvents(FIX, NOW, { ids: [] }), []);
  assert.deepEqual(cal.pickEvents(FIX, NOW, null), []);
  assert.deepEqual(cal.pickEvents(FIX, NOW, { ids: ["park-2026-11-07", "p1"] }).map((e) => e.id), ["park-2026-11-07"]);
  const live = JSON.parse(rd("data/approved_events.json"));
  assert.ok(Array.isArray(live.ids));
});

test("off-season CTA follows /markets/ visibility and the landing calendar reads the repo feed first", () => {
  // The landing page reads the vendored feed before the upstream fallback.
  const local = js.indexOf("/data/events.json");
  assert.ok(local > 0 && local < js.indexOf("raw.githubusercontent.com"), "vendored feed first");
  assert.match(js, /raw\.githubusercontent\.com\/JaySteelJewelry\/jaysteeljewelry\.github\.io\/main\/data\/approved_events\.json/);
  assert.match(js, /function failed\(/);
  // "Markets & archive" in the off-season block only exists while /markets/ is published.
  assert.match(js, /hasMarkets = !!\(DOC && DOC\.querySelector\("\.links a\[href='\/markets\/'\]"\)\)/);
  assert.match(js, /if \(hasMarkets\) \{[\s\S]*?more\.href = "\/markets\/"/);

  const noMarkets = clone(c);
  noMarkets.pages.markets = { ...noMarkets.pages.markets, published: false, menu: false };
  const r = renderAll({ content: noMarkets });
  assert.ok(!r["index.html"].includes('href="/markets/"'), "no markets button when /markets/ is unpublished");
  assert.ok(!js.includes('more.href = "/markets/"') || js.indexOf("if (hasMarkets)") < js.indexOf('more.href = "/markets/"'));
});

test("Dark steel look (Nov 6): one menu, no shop, no tagline, root landing", () => {
  assert.match(html, /<html lang="en" data-theme="dark">/);
  assert.match(html, /\/assets\/steel\.css/);
  assert.match(html, /\/assets\/landing\.css/);
  assert.doesNotMatch(html, /Shop the collection|brand__tag/);
  assert.match(html, /<h1 class="brand__name">JAY STEEL JEWELRY<\/h1>/);
  assert.equal((html.match(/id="smenu"/g) || []).length, 1);
});
