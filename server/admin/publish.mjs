/**
 * Studio publish: validate every draft, render the site, write only the files that changed.
 * Local mode rewrites the working tree; GitHub mode makes one commit on the content branch.
 */
import { PAGES, TEMPLATES, PAGE_TEMPLATES, DATA_FILES, MANAGED_FILES, renderSite } from "../content/render.mjs";
import { validateContent, validateCollection, validateLatest, prepareEvents } from "./validate.mjs";
import { todayET } from "../content/derive.mjs";

const parse = (text) => {
  try {
    return text == null ? null : JSON.parse(text);
  } catch {
    return undefined; // invalid JSON on disk: caller decides
  }
};

/** Read the five editable documents from the store. Missing optional files fall back to safe empties. */
export async function loadDrafts(store) {
  const files = await store.readFiles(["data/content.json", "data/collection.json", "data/events.json", "data/approved_events.json", "data/latest_post.json"]);
  const content = parse(files["data/content.json"]);
  const collection = parse(files["data/collection.json"]);
  const events = parse(files["data/events.json"]);
  const approved = parse(files["data/approved_events.json"]);
  const latest = files["data/latest_post.json"] == null ? { latest: null } : parse(files["data/latest_post.json"]);
  return { content, collection, events, approved, latest };
}

/**
 * @param {{store:object, drafts:{content:object,collection:object,events:object,approved:object,latest:object}, today?:string}} args
 */
export async function publishSite({ store, drafts, today = todayET() }) {
  const errors = [];
  const content = drafts && drafts.content;
  const collection = drafts && drafts.collection;
  const eventsDraft = drafts && drafts.events;
  const approvedDraft = drafts && drafts.approved;
  const latest = drafts && drafts.latest;

  if (!drafts || typeof drafts !== "object" || Array.isArray(drafts)) return { ok: false, status: 400, error: "invalid_drafts", errors: ["drafts: must be an object"] };
  for (const key of Object.keys(drafts)) if (!["content", "collection", "events", "approved", "latest"].includes(key)) errors.push(`drafts.${key}: unknown field`);

  const vc = validateContent(content);
  const vcol = validateCollection(collection);
  const vl = validateLatest(latest);
  errors.push(...vc.errors, ...vcol.errors, ...vl.errors);

  // Templates are the source of truth for every page. Public pages are optional on disk: an
  // unpublished page has no public file, and its template still renders it for the preview and sitemap.
  const read = await store.readFiles([...new Set([...TEMPLATES, ...PAGES, ...DATA_FILES])]);
  for (const t of TEMPLATES) if (typeof read[t] !== "string") errors.push(`page template missing in ${store.label}: ${t}`);
  const currentEvents = parse(read["data/events.json"]);
  const currentEventsDoc = currentEvents && typeof currentEvents === "object" ? currentEvents : null;

  let prepared = null;
  if (Array.isArray(eventsDraft && eventsDraft.events) || typeof (eventsDraft && eventsDraft.events) === "object") {
    prepared = prepareEvents({ events: { ...eventsDraft, managedBy: "studio" }, approved: approvedDraft, currentEvents: currentEventsDoc, today });
    errors.push(...prepared.errors);
  } else {
    errors.push("events: must be an object with an events list");
  }
  if (errors.length || !prepared || !prepared.ok) return { ok: false, status: 400, error: "validation_failed", errors };

  // Every poster/reel (and the latest post image) must already exist in the repo: CI pins that the
  // files named in collection.json are real, so publishing a path with no upload behind it would
  // turn the deploy red. Uploads commit their file first; this check makes the order mandatory.
  const mediaPaths = new Set();
  for (const p of collection.pieces) {
    mediaPaths.add(p.poster.slice(1));
    mediaPaths.add(p.video.slice(1));
  }
  if (latest.latest && latest.latest.image) mediaPaths.add(latest.latest.image.slice(1));
  let media;
  try {
    media = await store.readFiles([...mediaPaths]);
  } catch {
    return { ok: false, status: 502, error: "storage_unavailable", errors: ["Could not read the current files from storage. Nothing was changed."] };
  }
  for (const p of collection.pieces) {
    if (media[p.poster.slice(1)] == null) errors.push(`collection piece "${p.id}": poster ${p.poster} is not in the repo yet — upload it first`);
    if (media[p.video.slice(1)] == null) errors.push(`collection piece "${p.id}": reel ${p.video} is not in the repo yet — upload it first`);
  }
  if (latest.latest && latest.latest.image && media[latest.latest.image.slice(1)] == null) {
    errors.push(`latest post: image ${latest.latest.image} is not in the repo yet — upload it first`);
  }
  if (errors.length) return { ok: false, status: 400, error: "validation_failed", errors };

  const pages = Object.fromEntries(TEMPLATES.map((t) => [Object.keys(PAGE_TEMPLATES).find((k) => PAGE_TEMPLATES[k] === t), read[t]]));
  let rendered;
  try {
    rendered = renderSite({ pages, content, collection, events: prepared.events, approved: prepared.approved, latest });
  } catch (e) {
    return { ok: false, status: 400, error: "render_failed", errors: [String(e.message || e)] };
  }

  // A rendered value of null means the page is unpublished: null in `changed` deletes the public file.
  const changed = {};
  for (const rel of MANAGED_FILES) {
    if (!(rel in rendered)) continue;
    const before = read[rel];
    if (before !== rendered[rel]) changed[rel] = rendered[rel];
  }
  const changedList = Object.keys(changed);
  const removed = changedList.filter((rel) => changed[rel] === null);
  if (!changedList.length) return { ok: true, status: 200, mode: store.mode, changed: [], removed: [], message: "Nothing changed — everything is already up to date." };

  try {
    const res = await store.writeFiles(changed, "Update site content from Studio");
    return { ok: true, status: 200, mode: store.mode, changed: changedList, removed, message: `Published ${changedList.length} file(s).`, ...res };
  } catch (e) {
    if (e.code === "publish_conflict") return { ok: false, status: 409, error: "publish_conflict", errors: ["The branch moved while publishing. Reload Studio and publish again."] };
    return { ok: false, status: 502, error: "publish_failed", errors: ["The storage backend did not accept the publish. Nothing was changed."] };
  }
}
