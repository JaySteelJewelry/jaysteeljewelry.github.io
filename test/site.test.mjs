// node --test test/site.test.mjs — the landing page at /, the menu, page visibility and the theme toggle.
// Structural checks render from the committed templates with every page forced visible; visibility
// checks clone the content and flip published/menu flags, so the suite holds in any valid state.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { rd, has, docs, renderAll, allVisible, clone, escHtml, localRefs, R } from "./helpers.mjs";
import { MENU_ITEMS } from "../server/content/partials.mjs";
import { PAGES } from "../server/content/render.mjs";

const core = createRequire(import.meta.url)(R + "assets/events-core.js");
const home = createRequire(import.meta.url)(R + "assets/home.js");
const shared = rd("assets/steel.css");
const nav = rd("assets/steel-nav.js");
const init = rd("assets/theme-init.js");
const d = docs();
const c = allVisible(d.content);
const out = renderAll();
const html = out["index.html"];
const menuOf = (h) => h.slice(h.indexOf('<nav class="smenu"'), h.indexOf("</nav>", h.indexOf('<nav class="smenu"')));

test("landing shell: title from data, viewport, landmarks, local assets exist", () => {
  assert.match(html, /<html lang="en" data-theme="dark">/);
  assert.equal(html.match(/<title>([\s\S]*?)<\/title>/)[1], escHtml(c.pages.home.meta.title));
  assert.match(html, /name="viewport" content="width=device-width, initial-scale=1/);
  assert.match(html, /<main id="main"/);
  assert.match(html, /<header class="sbar">/);
  assert.match(html, /<footer/);
  assert.match(html, /<link rel="canonical" href="https:\/\/jaysteeljewelry\.github\.io\/">/);
  assert.match(html, /property="og:url" content="https:\/\/jaysteeljewelry\.github\.io\/"/);
  assert.match(html, /property="og:description" content="[^"]+"/);
  assert.doesNotMatch(html, /\/links\//, "the old /links/ URL is gone");
  assert.ok(localRefs(html).length > 0);
  for (const p of localRefs(html)) assert.ok(has(p.slice(1)), "missing local file " + p);
  assert.doesNotMatch(html.replace(/\bplaceholder="[^"]*"/g, ""), /TODO|lorem|PLACEHOLDER/i);
  assert.equal((html.match(/id="smenu"/g) || []).length, 1);
  assert.doesNotMatch(html, /tabbar|bottom-nav/);
});

test("landing content: brand mark, perks, CTAs and social tiles come from the data", () => {
  assert.match(html, /<h1 class="brand__name">JAY STEEL JEWELRY<\/h1>/);
  assert.ok(html.includes(escHtml(c.pages.home.brand.material)), "brand material line");
  for (const perk of c.pages.home.perks) assert.ok(html.includes("<li>" + escHtml(perk) + "</li>"), "perk: " + perk);
  assert.equal((html.match(/<li>/g) || []).length >= c.pages.home.perks.length, true);
  // Every social flagged for the landing page is a tile; none other.
  const landing = c.site.socials.filter((s) => s.landing && s.url);
  assert.ok(landing.length >= 1, "at least one social on the landing page");
  const socBlock = html.slice(html.indexOf('<ul class="socials"'), html.indexOf("</ul>", html.indexOf('<ul class="socials"')));
  assert.equal((socBlock.match(/class="soc"/g) || []).length, landing.length);
  for (const s of landing) assert.ok(socBlock.includes('href="' + s.url + '"'), s.id + " tile");
  assert.ok(html.includes('href="mailto:' + c.site.email + '"'));
  // The old home page (hero, FAQ, signup, latest post, contact anchor) is no longer public.
  for (const gone of ['id="nm"', 'id="latest"', 'id="faq"', 'id="contact"', 'id="sform"', "/#contact", "/#faq"]) assert.ok(!html.includes(gone), gone + " is gone");
  assert.doesNotMatch(html, /\/shop\//);
});

test("primary buttons follow page visibility; nothing links to an unpublished page", () => {
  assert.match(html, /<a class="btn" href="\/collection\/">/);
  assert.match(html, /<a class="btn" href="\/markets\/">/);

  const noCollection = clone(c);
  noCollection.pages.collection = { ...noCollection.pages.collection, published: false, menu: false };
  const r1 = renderAll({ content: noCollection });
  assert.equal(r1["collection/index.html"], null, "unpublished page has no public file");
  assert.ok(!r1["index.html"].includes('href="/collection/"'), "collection CTA hidden");
  for (const f of PAGES) if (typeof r1[f] === "string") assert.ok(!r1[f].includes('href="/collection/"'), f + " links to unpublished collection");
  assert.doesNotMatch(r1["sitemap.xml"], /\/collection\//);
  assert.match(r1["collection/index.html"] === null ? "<ok>" : "", /ok/);

  const noMarkets = clone(c);
  noMarkets.pages.markets = { ...noMarkets.pages.markets, published: false, menu: false };
  const r2 = renderAll({ content: noMarkets });
  assert.equal(r2["markets/index.html"], null);
  for (const f of PAGES) if (typeof r2[f] === "string") assert.ok(!r2[f].includes('href="/markets/"'), f + " links to unpublished markets");
  assert.doesNotMatch(r2["sitemap.xml"], /\/markets\//);
  // Collection cards still offer the email inquiry, but drop "See it in person" while /markets/ is offline.
  assert.ok(r2["collection/index.html"].includes("Ask about this piece"));
  assert.ok(!r2["collection/index.html"].includes("See it in person"));

  const noCircuit = clone(c);
  noCircuit.pages.circuit = { ...noCircuit.pages.circuit, published: false, menu: false };
  const r3 = renderAll({ content: noCircuit });
  assert.equal(r3["circuit/index.html"], null);
  for (const f of PAGES) if (typeof r3[f] === "string") assert.ok(!r3[f].includes('href="/circuit/"'), f + " links to unpublished circuit");
  assert.doesNotMatch(r3["sitemap.xml"], /\/circuit\//);

  const noPrivacy = clone(c);
  noPrivacy.pages.privacy = { ...noPrivacy.pages.privacy, published: false, menu: false };
  const r4 = renderAll({ content: noPrivacy });
  assert.equal(r4["privacy/index.html"], null);
  for (const f of PAGES) if (typeof r4[f] === "string") assert.ok(!r4[f].includes('href="/privacy/"'), f + " links to unpublished privacy");
  assert.doesNotMatch(r4["sitemap.xml"], /\/privacy\//);

  const noShop = clone(c);
  noShop.pages.shop = { ...noShop.pages.shop, published: false, menu: false };
  const r5 = renderAll({ content: noShop });
  assert.equal(r5["shop/index.html"], null);
  // Landing page and every other page keep working with only the minimum pages published.
  assert.match(r5["index.html"], /<h1 class="brand__name">JAY STEEL JEWELRY<\/h1>/);
});

test("menu: one full-screen overlay per page; entries follow published + menu; no theme control inside", () => {
  for (const f of PAGES) {
    if (f === "circuit/index.html") continue; // the Circuit is a stand-alone app without the site menu
    const h = out[f];
    assert.equal((h.match(/id="smenu"/g) || []).length, 1, f + ": one menu");
    assert.equal((h.match(/id="smenu-close"/g) || []).length, 1, f + ": one close button");
    assert.match(h, /<nav class="smenu" id="smenu" aria-label="Menu" hidden>/);
    const m = menuOf(h);
    assert.ok(!/theme|jsj-theme/i.test(m), f + ": no theme control in the menu");
    assert.ok(!/smenu__scrim/.test(h), f + ": no scrim element");
    for (const key of ["collection", "markets", "circuit"]) {
      const link = 'href="/' + key + '/"';
      assert.equal((m.match(new RegExp(link.replace(/\//g, "\\/"), "g")) || []).length, 1, f + ": one " + key + " entry in the menu");
    }
    assert.match(m, /href="mailto:[^"]+"/);
    assert.match(m, /href="\/jaysteel-market-logistics-app\/"/);
    // Desktop top bar lists the same page-backed entries on pages that have one.
    const top = h.match(/<nav class="sbar__nav" aria-label="Primary">([\s\S]*?)<\/nav>/);
    if (top) for (const key of ["collection", "markets", "circuit"]) assert.ok(top[1].includes('href="/' + key + '/"'), f + ": top bar " + key);
    // Narrow screens have no top bar, so the landing page is the only page where a page link cannot repeat.
    if (f === "index.html") {
      const main = h.slice(h.indexOf("<main"));
      assert.ok(!main.includes("/jaysteel-market-logistics-app/"));
      assert.ok(!main.includes('href="/circuit/"'));
    }
  }
  const m = menuOf(out["index.html"]);
  const order = MENU_ITEMS.map((it) => it.href);
  let last = -1;
  for (const href of order) {
    const at = m.indexOf('href="' + href + '"');
    assert.ok(at > last, "menu order: " + href);
    last = at;
  }
  assert.ok(m.indexOf("mailto:") > last, "Contact follows the pages");
  assert.ok(m.indexOf("/jaysteel-market-logistics-app/") > m.indexOf("mailto:"), "HQ comes last");
});

test("hiding a page from the menu keeps it published; unpublishing removes it from menu, top bar and footer", () => {
  const hidden = clone(c);
  hidden.pages.collection.menu = false;
  hidden.pages.collection.published = true;
  let r = renderAll({ content: hidden });
  assert.ok(typeof r["collection/index.html"] === "string", "page still published");
  for (const f of PAGES) {
    if (typeof r[f] !== "string" || f === "circuit/index.html") continue;
    assert.ok(!menuOf(r[f]).includes('href="/collection/"'), f + ": hidden from menu");
    const top = r[f].match(/<nav class="sbar__nav" aria-label="Primary">([\s\S]*?)<\/nav>/);
    if (top) assert.ok(!top[1].includes('href="/collection/"'), f + ": hidden from top bar");
    const sfoot = r[f].match(/<div class="sfoot">[\s\S]*?<\/footer>/);
    if (sfoot) assert.ok(!sfoot[0].includes('href="/collection/"'), f + ": hidden from footer");
  }
  assert.ok(r["index.html"].includes('href="/collection/"'), "landing CTA stays while the page is published");

  // Every menu switch off: menu keeps Contact and HQ, drops all three pages, top bar keeps Contact only.
  const bare = clone(c);
  for (const key of ["collection", "markets", "circuit"]) bare.pages[key].menu = false;
  r = renderAll({ content: bare });
  for (const key of ["collection", "markets", "circuit"]) {
    assert.ok(!menuOf(r["index.html"]).includes('href="/' + key + '/"'), key + " gone from menu");
    const top = r["privacy/index.html"].match(/<nav class="sbar__nav" aria-label="Primary">([\s\S]*?)<\/nav>/);
    assert.ok(!top[1].includes('href="/' + key + '/"'), key + " gone from top bar");
  }
  assert.match(menuOf(r["index.html"]), /mailto:/);
  assert.match(menuOf(r["index.html"]), /jaysteel-market-logistics-app/);

  // Publishing a page again (with menu on) restores the page, menu entry and footer link.
  const back = clone(hidden);
  back.pages.collection = { ...back.pages.collection, menu: true, published: true };
  r = renderAll({ content: back });
  assert.ok(typeof r["collection/index.html"] === "string");
  assert.ok(menuOf(r["index.html"]).includes('href="/collection/"'));
});

test("no public page carries a legacy /links/, /#contact or /#faq link", () => {
  for (const f of PAGES) {
    if (typeof out[f] !== "string") continue;
    for (const bad of ['href="/links/', "/links/", "/#contact", "/#faq", "links/index.html"]) assert.ok(!out[f].includes(bad), f + ": " + bad);
  }
  for (const f of ["index.html", "collection/index.html", "markets/index.html", "privacy/index.html", "shop/index.html", "404.html", "circuit/index.html"]) {
    assert.doesNotMatch(rd("server/content/templates/" + f), /\/links\/|links\.css|links\.js|share\.js[^"]*\?v=|#contact|#faq/, f);
  }
});

test("the season is subscribable from the landing page", () => {
  assert.match(html, /<link rel="alternate" type="text\/calendar"[^>]*href="\/season\.ics"/);
  assert.match(html, /class="sub" href="webcal:\/\/jaysteeljewelry\.github\.io\/season\.ics"/);
  assert.match(html, /href="https:\/\/calendar\.google\.com\/calendar\/render\?cid=webcal%3A%2F%2Fjaysteeljewelry\.github\.io%2Fseason\.ics" target="_blank" rel="noopener noreferrer"/);
  assert.match(html, /href="\/season\.ics"[^>]*download="jay-steel-season\.ics"/);
  const landingJs = rd("assets/landing.js");
  assert.doesNotMatch(landingJs, /webcal:/, "static markup: no script builds these links");
  assert.ok(html.indexOf("/assets/events-core.js") < html.indexOf("/assets/landing.js"), "events-core first");
  assert.ok(html.indexOf("/assets/steel-nav.js") < html.indexOf('<script src="/ptr.js'), "steel-nav before ptr.js");
  assert.match(rd("assets/landing.css"), /\[hidden\]\{display:none!important\}/);
});

test("share buttons point at the landing page URL, never /links/", () => {
  assert.equal(core.LINKS_PAGE, "https://jaysteeljewelry.github.io/");
  const share = rd("assets/share.js");
  assert.match(share, /https:\/\/jaysteeljewelry\.github\.io\//);
  assert.doesNotMatch(share, /\/links\//);
  const shareBlock = html.slice(html.indexOf('<ul class="share__row"'), html.indexOf("</ul>", html.indexOf('<ul class="share__row"')));
  assert.ok(shareBlock.length > 0, "share list present");
  assert.ok(shareBlock.includes("jaysteeljewelry.github.io%2F") || shareBlock.includes("jaysteeljewelry.github.io/"), "share URLs use the root");
  assert.doesNotMatch(shareBlock, /%2Flinks%2F|\/links\//);
  assert.match(shareBlock, /data-net="x"/);
  assert.match(shareBlock, /id="shareCopy"/);
});

test("theme toggle: dark default, light, match phone; applied before paint; toggle lives in the top bar", () => {
  // theme-init is a blocking head script on every page that paints in the shared theme.
  for (const f of ["index.html", "collection/index.html", "markets/index.html", "privacy/index.html", "shop/index.html", "404.html"]) {
    const h = out[f];
    const i = h.indexOf("/assets/theme-init.js"), s = h.indexOf('rel="stylesheet"');
    assert.ok(i > 0 && i < h.indexOf("</head>"), f + " theme-init in head");
    assert.ok(i < s, f + " theme-init before stylesheet");
    assert.ok(!/theme-init\.js[^>]*(defer|async)/.test(h), f + " theme-init must block");
    assert.match(rd("server/content/templates/" + f), /<script src="\/assets\/steel-nav\.js\?v=[0-9a-f]{8}" defer><\/script>/, f + ": steel-nav loads");
  }
  for (const f of ["index.html", "collection/index.html", "markets/index.html", "privacy/index.html"]) {
    assert.match(rd("server/content/templates/" + f), /<script src="\/ptr\.js\?v=[0-9a-f]{8}" defer><\/script>/, f + ": ptr.js kept");
  }
  assert.doesNotMatch(rd("server/content/templates/shop/index.html") + rd("server/content/templates/404.html"), /\/ptr\.js/);
  assert.match(init, /"dark"/);
  assert.match(init, /prefers-color-scheme: light/);
  // The toggle is injected into the top bar, before the burger, on every page that has the bar.
  assert.match(nav, /querySelector\("\.sbar__tools"\)/);
  assert.match(nav, /id = "theme-btn"/);
  assert.match(nav, /"sbar__theme"/);
  assert.match(nav, /insertBefore\(btn, burger\)/);
  assert.match(nav, /localStorage/);
  assert.match(nav, /"jsj-theme"/);
  assert.match(nav, /"Switch to light theme"/);
  assert.match(nav, /"Switch to dark theme"/);
  assert.match(nav, /ico-sun/);
  assert.match(nav, /ico-moon/);
  assert.doesNotMatch(nav, /innerHTML|document\.write|eval\(/);
  // Old menu theme control is gone; the top-bar toggle has its styles in both themes.
  assert.doesNotMatch(shared, /\.stheme/);
  assert.ok(!html.includes("stheme"));
  assert.match(shared, /\.sbar__theme\{[^}]*width:44px;height:44px/);
  assert.match(shared, /html\[data-theme="light"\] \.sbar__theme \.ico-sun\{display:none\}/);
  assert.match(shared, /html\[data-theme="light"\] \.sbar__theme \.ico-moon\{display:block\}/);
  assert.match(shared, /html\[data-theme="light"\]\{/);
});

test("menu redo: full-screen overlay, focus trap, Escape closes, aria-expanded kept in sync", () => {
  assert.match(shared, /\.smenu\{[^}]*position:fixed;inset:0/);
  assert.match(shared, /\.smenu\{[^}]*visibility:hidden/);
  assert.match(shared, /\.smenu\.is-open\{[^}]*visibility:visible/);
  assert.match(shared, /\.smenu__list\{[^}]*list-style:none/);
  assert.match(shared, /\.smenu__link\{[^}]*display:grid/);
  assert.match(shared, /\.smenu__link--hq/);
  assert.doesNotMatch(shared, /\.smenu__scrim|\.smenu__ic\b/);
  assert.match(shared, /@media \(prefers-reduced-motion:reduce\)\{[\s\S]*?\.smenu[,\{][^}]*transition:none/);
  assert.match(shared, /\.st-lock\{overflow:hidden/);
  assert.match(nav, /getElementById\("smenu-close"\)/);
  assert.match(nav, /setAttribute\("aria-expanded", "true"\)/);
  assert.match(nav, /setAttribute\("aria-expanded", "false"\)/);
  assert.match(nav, /e\.key === "Escape"/);
  assert.match(nav, /e\.key === "Tab"/);
  assert.match(nav, /document\.activeElement === z/);
  assert.match(nav, /document\.activeElement === a/);
  assert.match(nav, /st-lock/);
  assert.match(shared, /\.smenu__close\{/);
  assert.match(shared, /\.smenu__go\{/);
});

test("next market and recent season: same public rule, venue + city only", () => {
  const NOW = { date: "2026-11-06", time: "10:00" };
  const data = { events: [
    { id: "a", name: "Riverside Fall Market (Jacksonville Business Connections)", status: "booked", paid: true, date: "2026-11-08", start: "11:00", end: "15:00", venue: "Riverside Artist Square (under the Fuller Warren Bridge)", address: "725 Riverside Ave, Jacksonville, FL 32204" },
    { id: "b", name: "Unpaid", status: "booked", date: "2026-11-07", venue: "X", address: "Jacksonville, FL" },
    { id: "c", name: "Hyatt Place thing", status: "booked", paid: true, date: "2026-11-07", venue: "Hyatt Place", address: "Jacksonville, FL" },
    { id: "d", name: "Past", status: "booked", paid: true, date: "2026-11-01", venue: "X", address: "Jacksonville, FL" } ] };
  const ev = core.pickEvents(core.usableEvents(data), NOW, { ids: [] });
  assert.deepEqual(ev.map((e) => e.id), ["a"]);
  assert.equal(core.place(ev[0]), "Riverside Artist Square · Jacksonville, FL");
  assert.equal(core.displayName(ev[0].name), "Riverside Fall Market");
  assert.equal(core.hours(ev[0]), "11 AM – 3 PM");
  // Word boundaries, because DTSTAMP is the run's clock: 03:22:04 puts "32204" inside the stamp.
  assert.doesNotMatch(core.buildICS(ev[0], "https://jaysteeljewelry.github.io/"), /\b725\b|\b32204\b/);
  assert.match(html, /id="cal"/, "the calendar panel mounts here");
});

test("latest post helpers and data file shape (no public card right now)", () => {
  assert.equal(home.cleanCaption("Today!\n\nShop online: https://jaysteeljewelry.square.site\nAll our links: https://jaysteeljewelry.github.io/links/\n\n#a #b"), "Today!");
  const caption = home.cleanCaption("JAY STEEL @ St. Johns Fall Makers Market\n📅 Sat Nov 14 · 11 AM–2 PM\n📍 The Fountains at St. Johns, 175 Fountains Way, St Johns FL\nCome find us!");
  assert.doesNotMatch(caption, /175|Fountains Way/);
  assert.match(caption, /The Fountains at St. Johns, St Johns FL/);
  assert.match(caption, /Sat Nov 14 · 11 AM–2 PM/, "a time is not mistaken for an address");
  assert.match(home.cleanCaption("18K gold plating over 316L stainless steel"), /316L stainless steel/);
  assert.equal(home.cleanCaption("📍 175 Fountains Way"), "", "a line that was only the address is dropped");
  if (has("data/latest_post.json")) {
    const post = JSON.parse(rd("data/latest_post.json"));
    assert.ok(post.latest === null || (post.latest && /^https:\/\//.test(post.latest.permalink)));
    if (post.latest) {
      assert.doesNotMatch(JSON.stringify(post.latest), /square/i);
      if (post.latest.image) assert.ok(has(post.latest.image.split("?")[0].slice(1)), "latest image missing");
    }
  }
  assert.ok(!html.includes('id="latest"'), "no latest-post card on the landing page");
});

test("the next market is also described in schema.org, venue + city only", () => {
  assert.match(rd("assets/landing.js"), /core\.eventSchema\(e/);
  assert.match(rd("assets/landing.js"), /application\/ld\+json/);
  const e = { id: "r", name: "Riverside Fall Market (Jacksonville Business Connections)", status: "booked", paid: true,
    date: "2026-12-13", start: "11:00", end: "15:00", venue: "Riverwalk Artist Square (under the bridge), Riverside",
    address: "725 Riverside Ave, Jacksonville, FL 32204" };
  const s = core.eventSchema(e);
  assert.equal(s["@type"], "Event");
  assert.equal(s.name, "JAY STEEL JEWELRY at Riverside Fall Market");
  assert.equal(s.startDate, "2026-12-13T11:00-05:00", "Eastern standard time in December");
  assert.equal(s.endDate, "2026-12-13T15:00-05:00");
  assert.equal(s.location.address.addressLocality, "Jacksonville");
  assert.equal(s.location.address.addressRegion, "FL");
  assert.equal(s.location.address.streetAddress, undefined, "never a street address");
  assert.doesNotMatch(JSON.stringify(s), /725|Riverside Ave|32204/);
  assert.equal(core.etOffset("2026-07-04"), "-04:00", "daylight saving is in the offset");
});
