/**
 * Studio draft validation. Everything the admin UI sends is untrusted: check shape, limits, brand
 * rules (never "handmade"/"wholesale", no "square", no venue exclusions) and the event feed before
 * anything is rendered or committed.
 */
import core from "../../assets/events-core.js";
import { todayET } from "../content/derive.mjs";

export const SOCIAL_IDS = ["instagram", "tiktok", "facebook", "threads", "x", "pinterest", "youtube"];
export const CATEGORIES = { necklaces: "Necklace", earrings: "Earrings", bracelets: "Bracelets", sets: "Gift set" };
export const EVENT_STATUSES = ["booked", "approved", "confirmed", "accepted", "tentative", "pending", "conditional", "declined", "agreement"];
export const EVENT_FIELDS = ["id", "name", "series", "kind", "status", "paid", "date", "start", "end", "endDate", "venue", "city"];

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const ID_RE = /^[a-z0-9][a-z0-9-]{1,79}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;
const CTRL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
// Brand and privacy rules that hold everywhere an editor can type.
const BRAND_BAD = /\bhand[\s-]?made\b|\bwholesale\b|\bsquare\b|hyatt\s+place|park\s+street/i;
const MONEY_KEY = /"(?:price|priceCents|sku|cart|checkout)"\s*:/i;
const PHONE_BAD = /(?:href|content)="[^"]*\b(?:tel|sms):|323[\s.-]?2898|secret\s+woods|32216/i;

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** Check a plain string: type, length, control characters and brand rules. */
function checkStr(value, path, errors, { min = 0, max = 4000, required = true, brand = true } = {}) {
  if (typeof value !== "string") {
    if (required || value != null) errors.push(`${path}: must be text`);
    return;
  }
  const s = value;
  if (s.length < min) errors.push(`${path}: too short`);
  if (s.length > max) errors.push(`${path}: too long (max ${max})`);
  if (CTRL_RE.test(s)) errors.push(`${path}: control characters are not allowed`);
  if (brand && BRAND_BAD.test(s)) errors.push(`${path}: uses a forbidden brand term`);
}

function checkGroup(value, path, keys, errors, opts = {}) {
  if (!isObj(value)) { errors.push(`${path}: must be an object`); return; }
  for (const key of Object.keys(value)) if (!keys.includes(key)) errors.push(`${path}.${key}: unknown field`);
  for (const key of keys) {
    if (!(key in value)) { errors.push(`${path}.${key}: missing`); continue; }
    checkStr(value[key], `${path}.${key}`, errors, opts);
  }
}

function checkMeta(meta, path, errors, { description = true } = {}) {
  const keys = description ? ["title", "description"] : ["title"];
  checkGroup(meta, path, keys, errors, { min: 1, max: description ? 400 : 120, brand: true });
  if (isObj(meta) && typeof meta.title === "string" && meta.title.length > 120) errors.push(`${path}.title: too long (max 120)`);
}

const PAGE_GROUPS = {
  home: {
    hero: ["eyebrow", "claim", "lede", "ctaCollection", "ctaMarkets"],
    collection: ["eyebrow", "title", "cta", "lede"],
    standard: ["eyebrow", "title", "body1", "body2", "cta", "sealLineA", "sealLineB", "care"],
    markets: ["eyebrow", "title", "cta", "lede"],
    latest: ["eyebrow", "title", "signupEyebrow", "signupTitle", "signupLede", "signupButton"],
    contact: ["eyebrow", "title", "lede", "directLabel", "note"],
  },
  collection: {
    hero: ["eyebrow", "title", "lede", "notice"],
    closing: ["eyebrow", "title", "text", "ctaPrimary", "ctaSecondary"],
  },
  markets: {
    hero: ["eyebrow", "title", "lede", "ctaPrimary", "ctaSecondary"],
    next: ["eyebrow"],
    upcoming: ["eyebrow", "title"],
    archive: ["eyebrow"],
    notify: ["eyebrow", "title", "lede", "button"],
    visit: ["title", "lede", "ctaInstagram", "ctaAsk", "ctaCollection"],
  },
  links: {
    brand: ["material"],
    cta: ["instagramLabel", "instagramSub", "collectionLabel", "collectionSub", "marketsLabel", "marketsSub"],
    follow: ["title"],
    calendar: ["title", "lede", "subsLede"],
    share: ["title", "lede"],
  },
  privacy: {
    hero: ["eyebrow", "title", "lede", "updated"],
    aside: ["title", "text", "cta"],
    collect: ["title", "p1", "p2", "p3", "p4"],
    use: ["title", "text"],
    unsubscribe: ["title", "text", "button"],
    cookies: ["title", "text"],
    accessibility: ["title", "p1", "p2"],
    changes: ["title", "text"],
  },
  shop: { card: ["eyebrow", "title", "lede"] },
  notfound: { card: ["eyebrow", "title", "lede"] },
};

export function validateContent(content) {
  const errors = [];
  if (!isObj(content)) return { ok: false, errors: ["content: must be an object"] };
  for (const k of Object.keys(content)) if (!["version", "site", "pages"].includes(k)) errors.push(`content.${k}: unknown field`);
  if (content.version !== 1) errors.push("content.version: must be 1");

  // ---- site ----
  const site = content.site;
  if (!isObj(site)) errors.push("site: must be an object");
  else {
    const allowed = ["email", "calendar", "signupNote", "footerBlurb", "footerEditorial", "socials"];
    for (const k of Object.keys(site)) if (!allowed.includes(k)) errors.push(`site.${k}: unknown field`);
    if (typeof site.email !== "string" || !EMAIL_RE.test(site.email)) errors.push("site.email: must be a valid email address");
    checkStr(site.signupNote, "site.signupNote", errors, { min: 1, max: 600, brand: false });
    checkStr(site.footerBlurb, "site.footerBlurb", errors, { max: 400 });
    checkStr(site.footerEditorial, "site.footerEditorial", errors, { max: 200, brand: false });
    checkGroup(site.calendar, "site.calendar", ["title", "lede"], errors, { min: 1, max: 500 });
    if (!Array.isArray(site.socials)) errors.push("site.socials: must be a list");
    else {
      if (site.socials.length > 12) errors.push("site.socials: too many entries");
      const seen = new Set();
      site.socials.forEach((s, i) => {
        const p = `site.socials[${i}]`;
        if (!isObj(s)) { errors.push(`${p}: must be an object`); return; }
        for (const k of Object.keys(s)) if (!["id", "label", "url", "aria", "footer", "links"].includes(k)) errors.push(`${p}.${k}: unknown field`);
        if (!SOCIAL_IDS.includes(s.id)) errors.push(`${p}.id: unknown network`);
        else if (seen.has(s.id)) errors.push(`${p}.id: duplicate network`);
        else seen.add(s.id);
        checkStr(s.label, `${p}.label`, errors, { min: 1, max: 40 });
        if (typeof s.url !== "string" || (s.url !== "" && (!/^https:\/\/[^\s"']+$/i.test(s.url) || s.url.length > 300))) errors.push(`${p}.url: must be an https:// link`);
        checkStr(s.aria, `${p}.aria`, errors, { max: 160 });
        if (typeof s.footer !== "boolean" || typeof s.links !== "boolean") errors.push(`${p}: footer and links must be true or false`);
      });
    }
  }

  // ---- pages ----
  const pages = content.pages;
  if (!isObj(pages)) errors.push("pages: must be an object");
  else {
    for (const k of Object.keys(pages)) if (!PAGE_GROUPS[k]) errors.push(`pages.${k}: unknown page`);
    for (const [pageKey, groups] of Object.entries(PAGE_GROUPS)) {
      const page = pages[pageKey];
      if (!isObj(page)) { errors.push(`pages.${pageKey}: missing`); continue; }
      const expectedKeys = ["meta", ...Object.keys(groups)];
      if (pageKey === "home") expectedKeys.push("metals", "faq");
      if (pageKey === "links") expectedKeys.push("perks");
      for (const k of Object.keys(page)) if (!expectedKeys.includes(k)) errors.push(`pages.${pageKey}.${k}: unknown field`);
      checkMeta(page.meta, `pages.${pageKey}.meta`, errors, { description: pageKey !== "notfound" });
      for (const [g, keys] of Object.entries(groups)) {
        checkGroup(page[g], `pages.${pageKey}.${g}`, keys, errors, { min: 1, max: 4000, brand: g !== "latest" && g !== "faq" });
        if (isObj(page[g])) {
          for (const [k, v] of Object.entries(page[g])) {
            if (typeof v === "string" && v.length > (g === "latest" ? 800 : 2500)) errors.push(`pages.${pageKey}.${g}.${k}: too long`);
          }
        }
      }
      if (pageKey === "home") {
        if (!Array.isArray(page.metals) || page.metals.length < 1 || page.metals.length > 8) errors.push("pages.home.metals: must list 1-8 materials");
        else page.metals.forEach((m, i) => checkGroup(m, `pages.home.metals[${i}]`, ["title", "text"], errors, { min: 1, max: 300 }));
        const faq = page.faq;
        if (!isObj(faq)) errors.push("pages.home.faq: must be an object");
        else {
          for (const k of Object.keys(faq)) if (!["eyebrow", "title", "items"].includes(k)) errors.push(`pages.home.faq.${k}: unknown field`);
          checkStr(faq.eyebrow, "pages.home.faq.eyebrow", errors, { min: 1, max: 120, brand: false });
          checkStr(faq.title, "pages.home.faq.title", errors, { min: 1, max: 200 });
          if (!Array.isArray(faq.items) || faq.items.length < 1 || faq.items.length > 16) errors.push("pages.home.faq.items: must list 1-16 questions");
          else faq.items.forEach((it, i) => checkGroup(it, `pages.home.faq.items[${i}]`, ["q", "a"], errors, { min: 1, max: 2000, brand: false }));
        }
      }
      if (pageKey === "links") {
        if (!Array.isArray(page.perks) || page.perks.length < 1 || page.perks.length > 8) errors.push("pages.links.perks: must list 1-8 perks");
        else page.perks.forEach((p, i) => checkStr(p, `pages.links.perks[${i}]`, errors, { min: 1, max: 100, brand: false }));
      }
    }
  }

  const all = JSON.stringify({ site: content.site, pages: content.pages });
  if (PHONE_BAD.test(all)) errors.push("content: contains a phone link, phone number or home address");
  return { ok: !errors.length, errors };
}

export function validateCollection(collection) {
  const errors = [];
  if (!isObj(collection)) return { ok: false, errors: ["collection: must be an object"] };
  for (const k of Object.keys(collection)) if (!["updated", "forSaleOnline", "note", "pieces"].includes(k)) errors.push(`collection.${k}: unknown field`);
  if (collection.forSaleOnline !== false) errors.push("collection.forSaleOnline: online checkout stays off");
  if (!Array.isArray(collection.pieces) || collection.pieces.length < 1 || collection.pieces.length > 30) {
    errors.push("collection.pieces: must list 1-30 pieces");
    return { ok: false, errors };
  }
  const ids = new Set();
  collection.pieces.forEach((p, i) => {
    const path = `collection.pieces[${i}]`;
    if (!isObj(p)) { errors.push(`${path}: must be an object`); return; }
    for (const k of Object.keys(p)) if (!["id", "name", "category", "categoryLabel", "material", "summary", "details", "care", "video", "poster", "alt", "featured"].includes(k)) errors.push(`${path}.${k}: unknown field`);
    if (typeof p.id !== "string" || !ID_RE.test(p.id)) errors.push(`${path}.id: use lowercase letters, numbers and hyphens`);
    else if (ids.has(p.id)) errors.push(`${path}.id: duplicate id`);
    else ids.add(p.id);
    checkStr(p.name, `${path}.name`, errors, { min: 1, max: 80 });
    if (!CATEGORIES[p.category]) errors.push(`${path}.category: choose necklaces, earrings, bracelets or sets`);
    checkStr(p.categoryLabel, `${path}.categoryLabel`, errors, { min: 1, max: 30 });
    checkStr(p.material, `${path}.material`, errors, { min: 1, max: 120 });
    checkStr(p.summary, `${path}.summary`, errors, { min: 1, max: 300 });
    if (!Array.isArray(p.details) || p.details.length < 1 || p.details.length > 8) errors.push(`${path}.details: list 1-8 details`);
    else p.details.forEach((d, j) => checkStr(d, `${path}.details[${j}]`, errors, { min: 1, max: 160 }));
    if (p.care !== undefined) checkStr(p.care, `${path}.care`, errors, { max: 300 });
    checkStr(p.alt, `${path}.alt`, errors, { min: 1, max: 160 });
    if (typeof p.video !== "string" || !/^\/media\/reels\/web\/[a-z0-9-]+\.mp4$/.test(p.video)) errors.push(`${path}.video: must be /media/reels/web/<id>.mp4`);
    if (typeof p.poster !== "string" || !/^\/media\/reels\/web\/[a-z0-9-]+\.jpg$/.test(p.poster)) errors.push(`${path}.poster: must be /media/reels/web/<id>.jpg`);
    if (p.id && (p.video !== `/media/reels/web/${p.id}.mp4` || p.poster !== `/media/reels/web/${p.id}.jpg`)) errors.push(`${path}: video and poster must be named after the piece id`);
    if (typeof p.featured !== "boolean") errors.push(`${path}.featured: must be true or false`);
  });
  if (typeof collection.updated !== "string" || !DATE_RE.test(collection.updated)) errors.push("collection.updated: must be YYYY-MM-DD");
  const raw = JSON.stringify(collection);
  if (MONEY_KEY.test(raw)) errors.push("collection: lookbook only — no price, sku, cart or checkout fields");
  if (BRAND_BAD.test(raw)) errors.push("collection: uses a forbidden brand term");
  return { ok: !errors.length, errors };
}

function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Validate and normalize the events + allowlist drafts. Returns the prepared documents. */
export function prepareEvents({ events, approved, currentEvents, today = todayET() }) {
  const errors = [];
  if (!isObj(events) || !Array.isArray(events.events)) return { ok: false, errors: ["events: must be an object with an events list"] };
  if (events.events.length > 500) errors.push("events: too many rows (max 500)");

  const clean = [];
  const seen = new Set();
  events.events.forEach((e, i) => {
    const p = `events[${i}]`;
    if (!isObj(e)) { errors.push(`${p}: must be an object`); return; }
    for (const k of Object.keys(e)) if (!EVENT_FIELDS.includes(k)) errors.push(`${p}.${k}: unknown field`);
    const out = {};
    for (const k of EVENT_FIELDS) if (e[k] !== undefined && e[k] !== "") out[k] = e[k];
    if (typeof out.id !== "string" || !ID_RE.test(out.id)) errors.push(`${p}.id: use lowercase letters, numbers and hyphens`);
    else if (seen.has(out.id)) errors.push(`${p}.id: duplicate id "${out.id}"`);
    else seen.add(out.id);
    checkStr(out.name, `${p}.name`, errors, { min: 1, max: 140, brand: false });
    checkStr(out.venue, `${p}.venue`, errors, { min: 1, max: 140, brand: false });
    checkStr(out.city, `${p}.city`, errors, { min: 1, max: 80, brand: false });
    if (typeof out.city === "string" && !/^.+, FL$/.test(out.city)) errors.push(`${p}.city: use "City, FL" — venue and city only`);
    if (typeof out.date !== "string" || !core.realDate(out.date)) errors.push(`${p}.date: must be a real YYYY-MM-DD date`);
    if (out.endDate !== undefined && !core.realDate(out.endDate)) errors.push(`${p}.endDate: must be a real YYYY-MM-DD date`);
    for (const k of ["start", "end"]) if (out[k] !== undefined && (typeof out[k] !== "string" || !TIME_RE.test(out[k]))) errors.push(`${p}.${k}: use HH:MM`);
    if (typeof out.status !== "string" || !EVENT_STATUSES.includes(out.status)) errors.push(`${p}.status: choose a known status`);
    if (typeof out.paid !== "boolean") errors.push(`${p}.paid: must be true or false`);
    for (const k of ["series", "kind"]) if (out[k] !== undefined) checkStr(out[k], `${p}.${k}`, errors, { max: 60, brand: false });
    clean.push(out);
  });

  if (!isObj(approved) || !Array.isArray(approved.ids)) errors.push("approved: must be an object with an ids list");
  else {
    if (approved.ids.length > 500) errors.push("approved.ids: too many ids");
    const ids = new Set();
    approved.ids.forEach((id, i) => {
      if (typeof id !== "string" || !ID_RE.test(id)) errors.push(`approved.ids[${i}]: not an event id`);
      else if (ids.has(id)) errors.push(`approved.ids[${i}]: duplicate id`);
      else ids.add(id);
    });
  }
  if (errors.length) return { ok: false, errors };

  // Feed validation is the same code the pages trust; it also rejects impossible dates and bad times.
  const feed = { updated: "2000-01-01", timezone: "America/New_York", events: clean };
  const check = core.validateEvents(feed);
  if (check.problems.length) return { ok: false, errors: check.problems.map((x) => `events[${x.index}] (${x.id || "no id"}): ${x.problem}`) };

  const prevRaw = Array.isArray(currentEvents && currentEvents.events) ? currentEvents.events : null;
  // Compare in the same field order as `clean`, so key order alone never looks like an edit.
  const prev = prevRaw && prevRaw.map((e) => Object.fromEntries(EVENT_FIELDS.filter((k) => e && e[k] !== undefined && e[k] !== "").map((k) => [k, e[k]])));
  const changed = !prev || JSON.stringify(prev) !== JSON.stringify(clean) || (currentEvents && currentEvents.timezone) !== "America/New_York";
  const updated = changed ? (currentEvents && currentEvents.updated && currentEvents.updated > today ? currentEvents.updated : today) : (currentEvents && currentEvents.updated) || today;
  const outEvents = { updated, timezone: "America/New_York", managedBy: "studio", events: clean };
  for (const id of Object.keys(approved)) if (!["note", "ids"].includes(id)) errors.push(`approved.${id}: unknown field`);
  if (errors.length) return { ok: false, errors };
  const outApproved = { ...(typeof approved.note === "string" ? { note: approved.note.slice(0, 300) } : {}), ids: approved.ids };
  return { ok: true, errors: [], events: outEvents, approved: outApproved };
}

export function validateLatest(latest) {
  const errors = [];
  if (!isObj(latest)) return { ok: false, errors: ["latest post: must be an object"] };
  for (const k of Object.keys(latest)) if (!["latest", "updated_at"].includes(k)) errors.push(`latest.${k}: unknown field`);
  if (latest.latest === null) return { ok: true, errors: [] };
  const p = latest.latest;
  if (!isObj(p)) return { ok: false, errors: ["latest.latest: must be an object or null"] };
  for (const k of Object.keys(p)) if (!["permalink", "platform", "caption", "date", "image", "image_w", "image_h"].includes(k)) errors.push(`latest.${k}: unknown field`);
  if (typeof p.permalink !== "string" || !/^https:\/\/(www\.)?(facebook\.com|instagram\.com|x\.com|twitter\.com|tiktok\.com)\//.test(p.permalink) || p.permalink.length > 400) errors.push("latest.permalink: must be an https link to a Facebook, Instagram, X or TikTok post");
  if (!["facebook", "instagram", "x", "tiktok"].includes(p.platform)) errors.push("latest.platform: choose facebook, instagram, x or tiktok");
  if (typeof p.caption !== "string" || p.caption.length > 4000) errors.push("latest.caption: must be text up to 4000 characters");
  if (typeof p.date !== "string" || Number.isNaN(Date.parse(p.date))) errors.push("latest.date: must be an ISO date/time");
  if (p.image !== undefined && p.image !== "" && (typeof p.image !== "string" || !/^\/assets\/latest\/[a-z0-9-]+\.(jpg|png|webp)$/.test(p.image))) errors.push("latest.image: upload an image or leave it blank");
  for (const k of ["image_w", "image_h"]) if (p[k] !== undefined && (!Number.isInteger(p[k]) || p[k] < 1 || p[k] > 6000)) errors.push(`latest.${k}: must be a positive pixel size`);
  const raw = JSON.stringify(latest);
  if (/square/i.test(raw)) errors.push("latest post: store links are not allowed on the site");
  if (PHONE_BAD.test(raw)) errors.push("latest post: contains a phone link, phone number or home address");
  return { ok: !errors.length, errors };
}

export { daysInMonth };
