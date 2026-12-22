/* The public shape of the season feed.
   data/events.json is served from this repo, so it carries only what the pages render. The upstream
   working rows (notes, fees, contacts, application state, next steps) stay in the logistics repo.
   Every field below is read by assets/events-core.js, assets/landing.js, assets/markets.js or circuit/app.js —
   add it here first if a page ever needs more. */

import core from "../assets/events-core.js";

export const PUBLIC_FIELDS = [
  "id",
  "name",
  "series",
  "kind",
  "status",
  "paid",
  "date",
  "start",
  "end",
  "endDate",
  "venue",
  "city", // derived from `address` below — never copied raw, the street does not ship
];

/* Feed-level provenance, nothing personal. `managedBy: "studio"` marks a feed the owner edits in the
   Studio admin: the upstream sync then leaves it alone unless run with --force, and the freshness check
   does not tell the owner to run a sync that would overwrite their edits. */
export const META_FIELDS = ["updated", "timezone", "managedBy"];

/* Where a fresh copy of the feed lives. The sync and check:freshness read this one value, so the file
   the site ships and the file it is compared against can never turn out to be two different feeds. */
export const DEFAULT_SOURCE =
  "https://raw.githubusercontent.com/JaySteelJewelry/jaysteel-market-logistics-app/main/data/events.json";

export function sourceURL() {
  return process.env.EVENTS_SOURCE || DEFAULT_SOURCE;
}

export function project(payload) {
  const list = Array.isArray(payload) ? payload : (payload && payload.events) || [];
  const events = list.map((e) => {
    const out = {};
    for (const k of PUBLIC_FIELDS) if (e && e[k] !== undefined && k !== "city") out[k] = e[k];
    // Same rule the pages use: "725 Riverside Ave, Jacksonville, FL 32204" -> "Jacksonville, FL".
    const city = core.cityOf(e && e.address);
    if (city) out.city = city;
    return out;
  });
  if (Array.isArray(payload)) return events;
  const out = {};
  for (const k of META_FIELDS) if (payload && payload[k] !== undefined) out[k] = payload[k];
  out.events = events;
  return out;
}
