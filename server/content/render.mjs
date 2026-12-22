/**
 * The Studio renderer: data/content.json (+ collection, events, allowlist, latest post) -> the
 * committed public files.
 *
 * Single-value fields are `<!--ed:path.to.value-->…<!--/ed:path.to.value-->` regions inside the
 * committed pages; repeated blocks are `<!--ed-loop:name-->…<!--/ed-loop:name-->` regions rendered by
 * server/content/partials.mjs. Everything in a region is generated from data, so a committed page
 * must always equal renderSite() of the committed data (test/admin.test.mjs enforces that). Page
 * structure, CSP, scripts, head links and `?v=` hashes are outside the regions and never touched.
 */
import { renderInline, renderPlain, lookup, escapeHtml } from "./inline.mjs";
import { LOOPS } from "./partials.mjs";
import { buildSitemap, seasonICS } from "./derive.mjs";

export const PAGE_FILES = {
  home: "index.html",
  collection: "collection/index.html",
  markets: "markets/index.html",
  links: "links/index.html",
  privacy: "privacy/index.html",
  shop: "shop/index.html",
  notfound: "404.html",
};

export const PAGES = [...Object.values(PAGE_FILES), "circuit/index.html"];

export const DATA_FILES = [
  "data/content.json",
  "data/collection.json",
  "data/events.json",
  "data/approved_events.json",
  "data/latest_post.json",
  "season.ics",
  "sitemap.xml",
];

export const MANAGED_FILES = [...PAGES, ...DATA_FILES];

const ED_RE = /<!--ed:([A-Za-z0-9_.]+)-->[\s\S]*?<!--\/ed:\1-->/g;
const LOOP_RE = /<!--ed-loop:([a-z0-9-]+)-->[\s\S]*?<!--\/ed-loop:\1-->/g;

/** Apply `<!--ed:key-->` and `<!--ed-loop:name-->` regions. Unknown keys throw, so a typo cannot ship. */
function applyRegions(html, ctx) {
  const { content, email } = ctx;
  const opens = (html.match(/<!--ed:[A-Za-z0-9_.]+-->/g) || []).length;
  const closes = (html.match(/<!--\/ed:[A-Za-z0-9_.]+-->/g) || []).length;
  const loopOpens = (html.match(/<!--ed-loop:[a-z0-9-]+-->/g) || []).length;
  const loopCloses = (html.match(/<!--\/ed-loop:[a-z0-9-]+-->/g) || []).length;
  if (opens !== closes || loopOpens !== loopCloses) throw new Error("unbalanced edit region marker");
  html = html.replace(ED_RE, (_, key) => {
    const value = lookup(content, key);
    if (typeof value !== "string") throw new Error(`content field missing: ${key}`);
    return `<!--ed:${key}-->${renderInline(value, { email })}<!--/ed:${key}-->`;
  });
  html = html.replace(LOOP_RE, (_, name) => {
    const fn = LOOPS[name];
    if (!fn) throw new Error(`unknown loop region: ${name}`);
    return `<!--ed-loop:${name}-->${fn(ctx)}<!--/ed-loop:${name}-->`;
  });
  return html;
}

function setTag(html, pattern, replacement, label) {
  if (!pattern.test(html)) throw new Error(`meta tag not found: ${label}`);
  return html.replace(pattern, replacement);
}

/** Replace the editable head tags: <title>, description, og:* and twitter:* title/description. */
function applyMeta(html, meta, email) {
  if (!meta || typeof meta.title !== "string") throw new Error("page meta.title missing");
  const title = renderPlain(meta.title, { email });
  html = setTag(html, /<title>[\s\S]*?<\/title>/, `<title>${title}</title>`, "title");
  if (typeof meta.description === "string") {
    const desc = renderPlain(meta.description, { email });
    const pairs = [
      ['name="description"', desc],
      ['property="og:title"', title],
      ['property="og:description"', desc],
      ['name="twitter:title"', title],
      ['name="twitter:description"', desc],
    ];
    for (const [attr, value] of pairs) {
      const re = new RegExp(`(<meta ${attr} content=")[^"]*(">)`);
      // The coming-soon shop page carries no OG/Twitter tags; update the tags a page actually has.
      if (re.test(html)) html = html.replace(re, `$1${value}$2`);
    }
  }
  return html;
}

/** Point every mailto: link and displayed address at the site email from data/content.json. */
export function applyEmail(html, email) {
  const e = escapeHtml(email);
  return html
    .replace(/(href=")mailto:[^"?]+/g, `$1mailto:${e}`)
    .replace(/(<a\b[^>]*href="mailto:[^"]*"[^>]*>)([^<]*@[^<]*)<\/a>/g, (_, open, _text, close) => `${open}${e}</a>`)
    .replace(/data-email="[^"]*"/g, `data-email="${e}"`);
}

function instagramUrl(content) {
  const s = (content.site.socials || []).find((x) => x.id === "instagram");
  return s && /^https:\/\//.test(s.url || "") ? s.url : "";
}

/** Keep the static Instagram links outside the loops in step with site.socials[instagram]. */
function applyInstagram(html, page, url) {
  if (!url) return html;
  if (page === "links/index.html") {
    const cta = /(<a class="btn" href=")[^"]+(" target="_blank" rel="noopener noreferrer">\s*<span class="btn__icon btn__icon--ig")/;
    if (cta.test(html)) html = html.replace(cta, `$1${escapeHtml(url)}$2`);
    const noscript = /(New dates are posted on <a href=")[^"]+(">Instagram<\/a>\))/;
    if (noscript.test(html)) html = html.replace(noscript, `$1${escapeHtml(url)}$2`);
  }
  if (page === "markets/index.html") {
    const visit = /(<a class="cal-sub__b" href=")[^"]+(" target="_blank" rel="noopener noreferrer">Latest on Instagram<\/a>)/;
    if (visit.test(html)) html = html.replace(visit, `$1${escapeHtml(url)}$2`);
  }
  return html;
}

function pageKeyFor(file) {
  return Object.keys(PAGE_FILES).find((k) => PAGE_FILES[k] === file);
}

/** Render every page from the current page files (markers inside) and the draft data. */
export function renderPages({ pages, content, collection, email }) {
  const ctx = { content, collection, email };
  const out = {};
  for (const file of PAGES) {
    if (typeof pages[file] !== "string") throw new Error(`page missing: ${file}`);
    let html = pages[file];
    html = applyRegions(html, ctx);
    const key = pageKeyFor(file);
    if (key) html = applyMeta(html, content.pages[key].meta, email);
    html = applyEmail(html, email);
    if (key === "collection") {
      const n = (collection.pieces || []).length;
      html = html.replace(/(<p class="piece-count" id="piece-count"[^>]*>)[^<]*(<\/p>)/, `$1${n} ${n === 1 ? "piece" : "pieces"}$2`);
    }
    html = applyInstagram(html, file, instagramUrl(content));
    out[file] = html;
  }
  return out;
}

const pretty = (value) => JSON.stringify(value, null, 2) + "\n";

/**
 * Render every managed file. `pages` is a map of the 8 committed page paths to their current text;
 * the four data documents are the drafts to publish (not yet on disk in GitHub mode).
 */
export function renderSite({ pages, content, collection, events, approved, latest }) {
  const email = content.site.email;
  const out = renderPages({ pages, content, collection, email });
  out["data/content.json"] = pretty(content);
  out["data/collection.json"] = pretty(collection);
  out["data/events.json"] = pretty(events);
  out["data/approved_events.json"] = pretty(approved);
  out["data/latest_post.json"] = pretty(latest);
  out["season.ics"] = seasonICS(events, approved);
  out["sitemap.xml"] = buildSitemap({ feed: events, post: latest, collection });
  return out;
}
