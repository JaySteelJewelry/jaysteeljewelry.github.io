/**
 * Repeated markup for the Studio renderer: the menu, the desktop top-bar links, social lists and the
 * collection cards. Each function returns the exact inner HTML of an `<!--ed-loop:name-->` region in
 * the page templates. Menu items follow page visibility: a page appears only when it is published AND
 * its "Show in menu" switch is on (content.pages[key].published / .menu).
 */
import icons from "./icons.json" with { type: "json" };
import { escapeHtml as esc, renderInline } from "./inline.mjs";

export const DEFAULT_CARE = "wipe with a soft, dry cloth. Keep away from perfume, lotion and pool water, and store dry.";

const PLURAL = { necklaces: "Necklaces", earrings: "Earrings", bracelets: "Bracelets", sets: "Gift sets" };

/** Page-backed menu destinations, in menu order. */
export const MENU_ITEMS = [
  { key: "collection", label: "The Collection", note: "Six pieces, seen in motion", href: "/collection/", short: "Collection" },
  { key: "markets", label: "Markets & pop-ups", note: "Next dates, archive & calendar", href: "/markets/", short: "Markets" },
  { key: "circuit", label: "The Circuit", note: "The season in your pocket", href: "/circuit/", short: "Circuit" },
];

function inMenu(content, key) {
  const p = content.pages && content.pages[key];
  return !!p && p.published !== false && p.menu === true;
}
function isPublished(content, key) {
  const p = content.pages && content.pages[key];
  return !p || p.published !== false;
}

export function menuInner({ content, email, page }) {
  const rows = MENU_ITEMS.filter((it) => inMenu(content, it.key)).map((it) => ({ ...it, cls: "" }));
  rows.push({ key: "contact", label: "Contact", note: "Questions, custom requests, hellos", href: `mailto:${email}`, cls: "" });
  rows.push({ key: "hq", label: "JAY STEEL HQ", note: "The market season, in your pocket", href: "/jaysteel-market-logistics-app/", cls: " smenu__link--hq" });
  const out = rows.map((it, i) => {
    const cur = it.key === page ? ' aria-current="page"' : "";
    return `\t\t\t\t<li><a class="smenu__link${it.cls}" href="${esc(it.href)}"${cur}><span class="smenu__num" aria-hidden="true">${String(i + 1).padStart(2, "0")}</span><span class="smenu__lbl">${esc(it.label)}<small>${esc(it.note)}</small></span><span class="smenu__go" aria-hidden="true">→</span></a></li>`;
  });
  return "\n" + out.join("\n");
}

export function topnavInner({ content, email, page }) {
  const items = MENU_ITEMS.filter((it) => inMenu(content, it.key)).map((it) => ({ key: it.key, href: it.href, label: it.short }));
  items.push({ key: "contact", href: `mailto:${email}`, label: "Contact" });
  return (
    "\n" +
    items
      .map((it) => `\t\t\t\t<a href="${esc(it.href)}"${it.key === page ? ' aria-current="page"' : ""}>${esc(it.label)}</a>`)
      .join("\n") +
    "\n\t\t\t"
  );
}

export function footerSocialsInner({ content }) {
  const items = (content.site.socials || [])
    .filter((s) => s.footer && s.url)
    .map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.label)}</a></li>`);
  return "\n\t\t\t\t\t\t" + items.join("\n\t\t\t\t\t\t");
}

function collectionCard(p, index, email, content) {
  const id = esc(p.id);
  const q = encodeURIComponent(p.name).replace(/'/g, "%27");
  const details = (p.details || []).map((d) => `\t\t\t\t\t\t\t\t\t<li>${esc(d)}</li>`).join("\n");
  const marketsOn = isPublished(content, "markets");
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
    ...(marketsOn ? ['\t\t\t\t\t\t\t\t\t<a class="btn btn--line btn--sm" href="/markets/">See it in person</a>'] : []),
    "\t\t\t\t\t\t\t\t</div>",
    "\t\t\t\t\t\t\t</div>",
    "\t\t\t\t\t\t</article>",
    "\t\t\t\t\t</li>",
  ].join("\n");
}

export function collectionCardsInner({ collection, email, content }) {
  return "\n\t\t\t\t\t" + (collection.pieces || []).map((p, i) => collectionCard(p, i, email, content)).join("\n\t\t\t\t\t");
}

export function homePerksInner({ content, email }) {
  const items = (content.pages.home.perks || []).map((p) => `<li>${renderInline(p, { email })}</li>`);
  return "\n\t\t\t\t" + items.join("\n\t\t\t\t");
}

export function homeSocialsInner({ content }) {
  const items = (content.site.socials || [])
    .filter((s) => s.landing && s.url && icons[s.id])
    .map(
      (s) =>
        `<li><a class="soc" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(s.aria || s.label)}"><span class="soc__ic"><svg aria-hidden="true" focusable="false" viewBox="0 0 24 24">\n\t\t\t\t\t\t\t\t${icons[s.id]}\n\t\t\t\t\t\t\t</svg></span><span class="soc__name">${esc(s.label)}</span></a></li>`,
    );
  return "\n\t\t\t\t" + items.join("\n\t\t\t\t");
}

export const LOOPS = {
  menu: menuInner,
  topnav: topnavInner,
  "footer-socials": footerSocialsInner,
  "home-perks": homePerksInner,
  "home-socials": homeSocialsInner,
  "collection-cards": collectionCardsInner,
};
