/**
 * The Studio renderer: page templates (server/content/templates/) + data/content.json (+ collection,
 * events, allowlist, latest post) -> the committed public files.
 *
 * Single-value fields are `<!--ed:path.to.value-->…<!--/ed:path.to.value-->` regions inside the
 * templates; repeated blocks are `<!--ed-loop:name-->…<!--/ed-loop:name-->` regions rendered by
 * server/content/partials.mjs; `<!--ed-if:pub:key-->…<!--/ed-if:pub:key-->` drops a block when that
 * page is unpublished. Everything in a region is generated from data, so a committed public page must
 * always equal renderSite() of the committed data (test/admin.test.mjs enforces that). An unpublished
 * page renders to `null`: Studio deletes the public file, so its URL 404s until it is published again.
 * Page structure, CSP, scripts, head links and `?v=` hashes sit outside the regions and are never touched.
 */
import { renderInline, renderPlain, lookup, escapeHtml } from "./inline.mjs";
import { LOOPS } from "./partials.mjs";
import { buildSitemap, seasonICS } from "./derive.mjs";

export const PAGE_FILES = {
  home: "index.html",
  collection: "collection/index.html",
  markets: "markets/index.html",
  circuit: "circuit/index.html",
  privacy: "privacy/index.html",
  shop: "shop/index.html",
  notfound: "404.html",
};

/** Where the editable source of each public page lives. Never deleted when a page is unpublished. */
export const PAGE_TEMPLATES = {
  "index.html": "server/content/templates/index.html",
  "collection/index.html": "server/content/templates/collection/index.html",
  "markets/index.html": "server/content/templates/markets/index.html",
  "circuit/index.html": "server/content/templates/circuit/index.html",
  "privacy/index.html": "server/content/templates/privacy/index.html",
  "shop/index.html": "server/content/templates/shop/index.html",
  "404.html": "server/content/templates/404.html",
};

export const PAGES = [...Object.values(PAGE_FILES)];
export const TEMPLATES = Object.values(PAGE_TEMPLATES);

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
const IF_RE = /<!--ed-if:([a-z0-9:-]+)-->([\s\S]*?)<!--\/ed-if:\1-->/g;

/** Drop `<!--ed-if:pub:key-->` blocks whose page is unpublished; strip the markers otherwise. */
function applyIfs(html, content) {
  const opens = (html.match(/<!--ed-if:[a-z0-9:-]+-->/g) || []).length;
  const closes = (html.match(/<!--\/ed-if:[a-z0-9:-]+-->/g) || []).length;
  if (opens !== closes) throw new Error("unbalanced edit region marker");
  return html.replace(IF_RE, (_, cond, inner) => {
    const m = /^pub:([a-z0-9]+)$/.exec(cond);
    if (!m) throw new Error(`unknown edit condition: ${cond}`);
    const page = content.pages && content.pages[m[1]];
    if (!page) throw new Error(`unknown page in condition: ${cond}`);
    return page.published === false ? "" : inner;
  });
}

/** Apply `<!--ed:key-->`, `<!--ed-loop:name-->` and `<!--ed-if:…-->` regions. Unknown keys throw, so a typo cannot ship. */
function applyRegions(html, ctx) {
  const { content, email } = ctx;
  html = applyIfs(html, content);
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
      // The coming-soon shop page and the Circuit carry no OG/Twitter tags; update the tags a page actually has.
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
    // The displayed address inside a mailto link (even when the link also holds an icon).
    .replace(/<a\b[^>]*href="mailto:[^"]*"[^>]*>[\s\S]*?<\/a>/g, (tag) => tag.replace(/>[^<>]*@[^<>]*</g, `>${e}<`))
    .replace(/data-email="[^"]*"/g, `data-email="${e}"`);
}

function instagramUrl(content) {
  const s = (content.site.socials || []).find((x) => x.id === "instagram");
  return s && /^https:\/\//.test(s.url || "") ? s.url : "";
}

/** Keep the static Instagram links outside the loops in step with site.socials[instagram]. */
function applyInstagram(html, key, url) {
  if (!url) return html;
  if (key === "home") {
    html = html.replace(/(<a class="btn" href=")[^"]+("[^>]*data-instagram[^>]*>)/, `$1${escapeHtml(url)}$2`);
    const noscript = /(New dates are posted on <a href=")[^"]+(">Instagram<\/a>\))/;
    if (noscript.test(html)) html = html.replace(noscript, `$1${escapeHtml(url)}$2`);
  }
  if (key === "markets") {
    html = html.replace(/(<a class="cal-sub__b" href=")[^"]+("[^>]*data-instagram[^>]*>)/, `$1${escapeHtml(url)}$2`);
  }
  return html;
}

function pageKeyFor(file) {
  return Object.keys(PAGE_FILES).find((k) => PAGE_FILES[k] === file);
}

/** Render every page from its template (markers inside) and the draft data. Unpublished pages render to null. */
export function renderPages({ pages, content, collection, email }) {
  const out = {};
  for (const file of PAGES) {
    if (typeof pages[file] !== "string") throw new Error(`page template missing: ${file}`);
    const key = pageKeyFor(file);
    const page = content.pages && content.pages[key];
    if (!page) throw new Error(`content field missing: pages.${key}`);
    if (page.published === false) {
      out[file] = null;
      continue;
    }
    let html = pages[file];
    html = applyRegions(html, { content, collection, email, page: key });
    html = applyMeta(html, page.meta, email);
    html = applyEmail(html, email);
    if (key === "collection") {
      const n = (collection.pieces || []).length;
      html = html.replace(/(<p class="piece-count" id="piece-count"[^>]*>)[^<]*(<\/p>)/, `$1${n} ${n === 1 ? "piece" : "pieces"}$2`);
    }
    html = applyInstagram(html, key, instagramUrl(content));
    out[file] = html;
  }
  return out;
}

const pretty = (value) => JSON.stringify(value, null, 2) + "\n";

/**
 * Render every managed file. `pages` maps the 7 public page paths to their template text; data
 * documents are the drafts to publish (not yet on disk in GitHub mode). Unpublished pages return null.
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
  out["sitemap.xml"] = buildSitemap({ feed: events, post: latest, collection, pages: content.pages });
  return out;
}
