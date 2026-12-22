// Shared test helpers. Studio can publish or unpublish any page at any time (an unpublished page has
// no public file on disk) and can edit page copy and menu switches, so structural tests render from
// the committed templates + committed data with every page forced visible instead of reading the
// working tree. Tests that check how visibility flags behave clone the content and flip the flags.
import { readFileSync, existsSync } from "node:fs";
import { TEMPLATES, PAGE_TEMPLATES, PAGES, renderSite } from "../server/content/render.mjs";

export const R = new URL("..", import.meta.url).pathname;
export const rd = (f) => readFileSync(R + f, "utf8");
export const has = (f) => existsSync(R + f);
export const clone = (v) => JSON.parse(JSON.stringify(v));
export const escHtml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function docs() {
  const j = (f) => JSON.parse(rd(f));
  return {
    content: j("data/content.json"),
    collection: j("data/collection.json"),
    events: j("data/events.json"),
    approved: j("data/approved_events.json"),
    latest: j("data/latest_post.json"),
  };
}

/** Public file -> committed template text. */
export function templates() {
  return Object.fromEntries(TEMPLATES.map((t) => [Object.keys(PAGE_TEMPLATES).find((k) => PAGE_TEMPLATES[k] === t), rd(t)]));
}

/** A valid content document where every page is published and every menu-capable page is in the menu. */
export function allVisible(content) {
  const c = clone(content);
  for (const key of Object.keys(c.pages)) c.pages[key].published = true;
  for (const key of ["collection", "markets", "circuit"]) c.pages[key].menu = true;
  return c;
}

/** Render the whole site from the committed templates with all pages visible (unless overridden). */
export function renderAll(over = {}) {
  const d = docs();
  return renderSite({
    pages: over.pages || templates(),
    content: over.content || allVisible(d.content),
    collection: over.collection || d.collection,
    events: over.events || d.events,
    approved: over.approved || d.approved,
    latest: over.latest === undefined ? d.latest : over.latest,
  });
}

/** Every local file URL referenced by an <img src>, <source srcset>, <link href> or <script src>. */
export function localRefs(html) {
  const out = [];
  for (const m of html.matchAll(/(?:src|href)="(\/[^"?#]+)(?:[?#][^"]*)?"/g)) {
    const p = m[1];
    if (p === "/" || p.endsWith("/")) continue; // another page, not a file
    if (p === "/jaysteel-market-logistics-app" || p === "/robots.txt") continue;
    out.push(p);
  }
  for (const m of html.matchAll(/srcset="([^"]+)"/g)) {
    for (const part of m[1].split(",")) {
      const p = part.trim().split(/\s+/)[0].split("?")[0];
      if (p.startsWith("/")) out.push(p);
    }
  }
  return [...new Set(out)];
}
