/**
 * Repeated markup for the Studio renderer: social link lists, FAQ items, material rows, and the
 * collection cards on /collection/ and the home rail. Each function returns the exact inner HTML of
 * an `<!--ed-loop:name-->` region in the committed pages.
 */
import icons from "./icons.json" with { type: "json" };
import { escapeHtml as esc, renderInline } from "./inline.mjs";

export const DEFAULT_CARE = "wipe with a soft, dry cloth. Keep away from perfume, lotion and pool water, and store dry.";

const PLURAL = { necklaces: "Necklaces", earrings: "Earrings", bracelets: "Bracelets", sets: "Gift sets" };

export function footerSocialsInner({ content }) {
  const items = (content.site.socials || [])
    .filter((s) => s.footer && s.url)
    .map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.label)}</a></li>`);
  return "\n\t\t\t\t\t\t" + items.join("\n\t\t\t\t\t\t");
}

export function faqsInner({ content, email }) {
  const items = (content.pages.home.faq.items || []).map((item) =>
    [
      "\t\t\t\t\t<details>",
      `\t\t\t\t\t\t<summary>${renderInline(item.q, { email })}</summary>`,
      '\t\t\t\t\t\t<div class="faq__a">',
      `\t\t\t\t\t\t\t<p>${renderInline(item.a, { email })}</p>`,
      "\t\t\t\t\t\t</div>",
      "\t\t\t\t\t</details>",
    ].join("\n"),
  );
  return "\n" + items.join("\n");
}

export function metalsInner({ content, email }) {
  const items = (content.pages.home.metals || []).map((m, i) =>
    [
      '<div class="metal">',
      `\t\t\t\t\t\t<span class="metal__num">${String(i + 1).padStart(2, "0")}</span>`,
      "\t\t\t\t\t\t<div>",
      `\t\t\t\t\t\t\t<h3>${renderInline(m.title, { email })}</h3>`,
      `\t\t\t\t\t\t\t<p>${renderInline(m.text, { email })}</p>`,
      "\t\t\t\t\t\t</div>",
      "\t\t\t\t\t</div>",
    ].join("\n"),
  );
  return items.join("\n\t\t\t\t\t");
}

function homeCard(p, index) {
  const id = esc(p.id);
  return [
    '\t\t\t\t\t<article class="piece-card">',
    '\t\t\t\t\t\t<div class="piece-card__media">',
    `\t\t\t\t\t\t\t<video class="reel" muted loop playsinline preload="none" poster="${esc(p.poster)}" data-reel aria-hidden="true" tabindex="-1">`,
    `\t\t\t\t\t\t\t\t<source src="${esc(p.video)}" type="video/mp4">`,
    `\t\t\t\t\t\t\t</video><span class="piece-card__cat">${esc(p.categoryLabel)}</span>`,
    "\t\t\t\t\t\t</div>",
    '\t\t\t\t\t\t<div class="piece-card__body">',
    `\t\t\t\t\t\t\t<p class="piece-card__index">${String(index + 1).padStart(2, "0")}</p>`,
    `\t\t\t\t\t\t\t<h3 class="piece-card__name"><a href="/collection/#${id}">${esc(p.name)}</a></h3>`,
    `\t\t\t\t\t\t\t<p class="piece-card__mat">${esc(p.material)}</p>`,
    `\t\t\t\t\t\t\t<p class="piece-card__desc">${esc(p.summary)}</p>`,
    `\t\t\t\t\t\t\t<a class="piece-card__link" href="/collection/#${id}">View piece <span aria-hidden="true">→</span></a>`,
    "\t\t\t\t\t\t</div>",
    "\t\t\t\t\t</article>",
  ].join("\n");
}

/** Up to three pieces for the home rail: featured ones first, then the rest in order. */
export function homeRailPieces(collection) {
  const pieces = collection.pieces || [];
  const featured = pieces.filter((p) => p.featured === true);
  const rest = pieces.filter((p) => p.featured !== true);
  return featured.concat(rest).slice(0, 3);
}

export function homeRailInner({ collection }) {
  const cards = homeRailPieces(collection).map(homeCard);
  return "\n" + cards.join("\n");
}

function collectionCard(p, index, email) {
  const id = esc(p.id);
  const q = encodeURIComponent(p.name).replace(/'/g, "%27");
  const details = (p.details || []).map((d) => `\t\t\t\t\t\t\t\t\t\t<li>${esc(d)}</li>`).join("\n");
  return [
    "\t\t\t\t\t<li>",
    `\t\t\t\t\t\t<article class="piece-card piece-card--full" id="${id}" data-category="${esc(p.category)}">`,
    '\t\t\t\t\t\t\t<div class="piece-card__media">',
    `\t\t\t\t\t\t\t\t<video class="reel" muted loop playsinline preload="none" poster="${esc(p.poster)}" data-reel aria-hidden="true" tabindex="-1">`,
    `\t\t\t\t\t\t\t\t\t<source src="${esc(p.video)}" type="video/mp4">`,
    `\t\t\t\t\t\t\t\t</video><span class="piece-card__cat">${esc(p.categoryLabel)}</span>`,
    "\t\t\t\t\t\t\t</div>",
    '\t\t\t\t\t\t\t<div class="piece-card__body">',
    `\t\t\t\t\t\t\t\t<p class="piece-card__index">${String(index + 1).padStart(2, "0")} · ${esc(PLURAL[p.category] || p.categoryLabel)}</p>`,
    `\t\t\t\t\t\t\t\t<h2 class="piece-card__name">${esc(p.name)}</h2>`,
    `\t\t\t\t\t\t\t\t<p class="piece-card__mat">${esc(p.material)}</p>`,
    `\t\t\t\t\t\t\t\t<p class="piece-card__desc">${esc(p.summary)}</p>`,
    '\t\t\t\t\t\t\t\t<details class="piece-card__more">',
    "\t\t\t\t\t\t\t\t\t<summary>Details &amp; care</summary>",
    "\t\t\t\t\t\t\t\t\t<ul>",
    details,
    "\t\t\t\t\t\t\t\t\t</ul>",
    `\t\t\t\t\t\t\t\t\t<p class="piece-card__care">Care: ${esc(p.care || DEFAULT_CARE)}</p>`,
    "\t\t\t\t\t\t\t\t</details>",
    '\t\t\t\t\t\t\t\t<div class="piece-card__actions">',
    `\t\t\t\t\t\t\t\t\t<a class="btn btn--gold btn--sm" href="mailto:${esc(email)}?subject=Question%20about%20the%20${q}&amp;body=Hi%20JAY%20STEEL%2C%0A%0AI%27d%20like%20to%20ask%20about%20the%20${q}.%0A%0AThanks%21">Ask about this piece</a>`,
    '\t\t\t\t\t\t\t\t\t<a class="btn btn--line btn--sm" href="/markets/">See it in person</a>',
    "\t\t\t\t\t\t\t\t</div>",
    "\t\t\t\t\t\t\t</div>",
    "\t\t\t\t\t\t</article>",
    "\t\t\t\t\t</li>",
  ].join("\n");
}

export function collectionCardsInner({ collection, email }) {
  return "\n" + (collection.pieces || []).map((p, i) => collectionCard(p, i, email)).join("\n");
}

export function linksPerksInner({ content, email }) {
  const items = (content.pages.links.perks || []).map((p) => `<li>${renderInline(p, { email })}</li>`);
  return "\n\t\t\t\t" + items.join("\n\t\t\t\t");
}

export function linksSocialsInner({ content }) {
  const items = (content.site.socials || [])
    .filter((s) => s.links && s.url && icons[s.id])
    .map(
      (s) =>
        `<li><a class="soc" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(s.aria || s.label)}"><span class="soc__ic"><svg aria-hidden="true" focusable="false" viewBox="0 0 24 24">\n\t\t\t\t\t\t\t\t${icons[s.id]}\n\t\t\t\t\t\t\t</svg></span><span class="soc__name">${esc(s.label)}</span></a></li>`,
    );
  return "\n\t\t\t\t" + items.join("\n\t\t\t\t");
}

export const LOOPS = {
  "footer-socials": footerSocialsInner,
  faqs: faqsInner,
  metals: metalsInner,
  "home-rail": homeRailInner,
  "collection-cards": collectionCardsInner,
  "links-perks": linksPerksInner,
  "links-socials": linksSocialsInner,
};
