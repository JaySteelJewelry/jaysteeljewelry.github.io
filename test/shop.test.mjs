import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { renderAll, rd, has, docs, allVisible, escHtml } from "./helpers.mjs";
const root = path.resolve(new URL("..", import.meta.url).pathname);
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

test("/shop/ is offline: coming-soon page, no products, no Buy, no store or /links/ link", () => {
  const html = renderAll()["shop/index.html"];
  const c = allVisible(docs().content);
  assert.equal(html.match(/<title>([\s\S]*?)<\/title>/)[1], escHtml(c.pages.shop.meta.title));
  assert.match(html, /name="robots" content="noindex"/);
  assert.doesNotMatch(html, /<script[^>]+(shop|checkout)\.js/);
  assert.doesNotMatch(html, />\s*Buy\s*</i);
  assert.doesNotMatch(html, /square/i);
  assert.ok(!html.includes("/links/"));
  assert.ok(!html.includes('href="/shop/"'));
  assert.match(html, /href="mailto:[^"]+"/);
  for (const p of [...html.matchAll(/href="(\/[^"#]*\/)"/g)].map((m) => m[1])) {
    if (p === "/" || p === "/jaysteel-market-logistics-app/") continue;
    assert.ok(["/collection/", "/markets/", "/circuit/", "/privacy/"].includes(p), "unexpected shop link " + p);
  }
});

// The old checkout read prices from shop/products.json in the visitor's browser and built the PayPal
// order there, so a bought amount could be edited. Checkout must stay server-side: no page script may
// assemble an order body. Matching the amount fields (not just "paypal") leaves a correct server-driven
// integration -- paypal.Buttons({ createOrder: () => fetch("/api/orders") }) -- free to ship.
test("no script a page loads builds a PayPal order in the browser", () => {
  const pages = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      if (e.name.startsWith(".") || e.name === "node_modules" || e.name === "test") continue;
      const rel = dir ? dir + "/" + e.name : e.name;
      if (e.isDirectory()) walk(rel); else if (e.name.endsWith(".html")) pages.push(rel);
    }
  })("");
  const loaded = new Set();
  for (const p of pages) for (const m of read(p).matchAll(/<script\b[^>]*\bsrc="(\/[^"?#]+)/g)) loaded.add(m[1].slice(1));
  assert.ok(loaded.size > 0, "no page loads a local script");
  for (const f of loaded) {
    assert.doesNotMatch(read(f), /actions\.order\.create|unit_amount\s*:|purchase_units\s*:/, f + ": client-built PayPal order");
  }
});

test("no public page links to /shop/ or a store", () => {
  const files = [
    "index.html", "collection/index.html", "markets/index.html", "privacy/index.html", "404.html",
    "shop/index.html", "links-preview/index.html", "circuit/index.html",
    "assets/home.js", "assets/markets.js", "assets/landing.js", "assets/catalog.js", "assets/reels.js", "assets/subscribe.js", "assets/steel-nav.js",
  ];
  for (const f of files) {
    if (!has(f)) continue;
    const s = read(f);
    assert.doesNotMatch(s, /href="\/?shop\/?["#]/, f);
    assert.doesNotMatch(s, /square/i, f);
    assert.doesNotMatch(s, /#shop/, f);
  }
  // Rendered pages (all pages published) never link to /shop/ or a store either.
  for (const [f, s] of Object.entries(renderAll())) {
    if (typeof s !== "string" || !f.endsWith(".html")) continue;
    assert.doesNotMatch(s, /href="\/?shop\/?["#]/, f);
    assert.doesNotMatch(s, /square/i, f);
  }
});
