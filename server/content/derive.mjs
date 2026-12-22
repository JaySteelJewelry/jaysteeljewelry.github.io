/**
 * Derived files written on every Studio publish: season.ics and sitemap.xml.
 *
 * These mirror scripts/season-ics.mjs and scripts/sitemap.mjs (which cannot be imported here because
 * `scripts/` is excluded from serverless deployments). test/admin.test.mjs asserts the two copies
 * produce byte-identical output for the same data.
 */
import core from "../../assets/events-core.js";

export const ORIGIN = "https://jaysteeljewelry.github.io";

export const SITEMAP_PAGES = [
  { key: "home", path: "/", changefreq: "weekly", priority: "1.0", sources: ["feed"] },
  { key: "collection", path: "/collection/", changefreq: "monthly", priority: "0.9", sources: ["collection"] },
  { key: "markets", path: "/markets/", changefreq: "weekly", priority: "0.9", sources: ["feed"] },
  { key: "circuit", path: "/circuit/", changefreq: "daily", priority: "0.6", sources: ["feed"] },
  { key: "privacy", path: "/privacy/", changefreq: "yearly", priority: "0.3", sources: [] },
];

const SITEMAP_HEADER = `<!-- Written by scripts/sitemap.mjs from data/events.json, data/latest_post.json, data/collection.json and data/content.json:
     each <lastmod> is the day that page's own data says it changed, so it cannot go stale the way a typed date does.
     Pages set to unpublished in Studio are left out. /shop/ is noindex and /jaysteel-hq/ is disallowed in robots.txt, so neither is listed.
     npm run sitemap rewrites this file; npm run check:sitemap fails when it is behind the data. -->`;

function ymd(value) {
  const s = String(value == null ? "" : value).replace(/\D/g, "");
  return s.length >= 8 ? s.slice(0, 4) + "-" + s.slice(4, 6) + "-" + s.slice(6, 8) : "";
}

function feedAsOf(feed) {
  return ymd(feed && feed.updated);
}
function collectionAsOf(collection) {
  return ymd(collection && collection.updated);
}
function postAsOf(post) {
  const p = post && post.latest;
  return ymd(p && p.date) || ymd(post && post.updated_at);
}

function newest(days) {
  return days.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().pop() || "";
}

export function lastmods({ feed, post, collection } = {}) {
  const days = { feed: feedAsOf(feed), post: postAsOf(post), collection: collectionAsOf(collection) };
  return SITEMAP_PAGES.map((page) => ({
    path: page.path,
    lastmod: newest(page.sources.map((source) => days[source])),
    missing: page.sources.filter((source) => !days[source]),
  }));
}

export function buildSitemap(data = {}) {
  const flags = data.pages || null;
  const dates = lastmods(data).filter((d) => {
    const page = SITEMAP_PAGES.find((p) => p.path === d.path);
    return !(flags && flags[page.key] && flags[page.key].published === false);
  });
  const urls = dates.map(({ path, lastmod }) => {
    const lines = ["  <url>", `    <loc>${ORIGIN}${path}</loc>`];
    if (lastmod) lines.push(`    <lastmod>${lastmod}</lastmod>`);
    const page = SITEMAP_PAGES.find((p) => p.path === path);
    lines.push(`    <changefreq>${page.changefreq}</changefreq>`, `    <priority>${page.priority}</priority>`, "  </url>");
    return lines.join("\n");
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    SITEMAP_HEADER,
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    "</urlset>",
    "",
  ].join("\n");
}

function stampFor(feed) {
  const s = String((feed && feed.updated) || "").replace(/\D/g, "").slice(0, 8);
  return s.length === 8 ? s + "T120000Z" : undefined;
}

/** /season.ics as text for a feed + allowlist. */
export function seasonICS(feed, approved) {
  const events = core.pickEvents(core.usableEvents(feed), null, approved, { includePast: true });
  return core.buildSeasonICS(events, stampFor(feed));
}

/** Today's date in Eastern time, YYYY-MM-DD. */
export function todayET(now = new Date()) {
  return core.nowET(now).date;
}
