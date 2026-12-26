#!/usr/bin/env node
/* Refresh the vendored season feed:  node scripts/sync-events.mjs
   The site serves data/events.json from this repo, so publishing a change means committing that file.
   This pulls the upstream copy, validates it, projects it to the public fields (see feed-projection.mjs)
   and only then writes — one bad entry upstream never lands, and internal rows never ship. */
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { project, sourceURL } from "./feed-projection.mjs";
import { seasonICS, readApproved } from "./season-ics.mjs";
import { writeSitemap } from "./sitemap.mjs";

const core = createRequire(import.meta.url)("../assets/events-core.js");
const UPSTREAM = sourceURL();
const OUT = new URL("../data/events.json", import.meta.url);
const ICS = new URL("../season.ics", import.meta.url);
const FORCE = process.argv.includes("--force");

// A feed edited in Studio belongs to the owner: the daily upstream sync must never silently replace it.
try {
  const existing = JSON.parse(await readFile(OUT, "utf8"));
  if (!FORCE && existing && existing.managedBy === "studio") {
    console.log("data/events.json is managed in Studio (managedBy: studio) — upstream sync skipped. Run with --force to replace it with upstream.");
    process.exit(0);
  }
} catch (e) {
  if (e.code !== "ENOENT") console.warn(`could not read the current data/events.json (${e.message}) — continuing`);
}

try {
  const res = await fetch(UPSTREAM);
  if (!res.ok) throw new Error(`${UPSTREAM} -> HTTP ${res.status}`);
  const payload = await res.json();
  const { problems } = core.validateEvents(payload);
  if (problems.length) {
    for (const p of problems) console.error(`✖ event ${p.index} (${p.id || "no id"}): ${p.problem}`);
    throw new Error(`${problems.length} problem(s) upstream — data/events.json left unchanged`);
  }
  const publicFeed = project(payload);
  const published = Array.isArray(publicFeed) ? publicFeed : publicFeed.events;
  const again = core.validateEvents(publicFeed);
  if (again.problems.length) throw new Error("the projected feed failed validation — nothing written");
  await writeFile(OUT, JSON.stringify(publicFeed, null, 2) + "\n");
  console.log(`\n  wrote data/events.json — ${published.length} events, 0 problems, public fields only`);
  // The subscription is written from the same feed, in the same run, so it can never lag behind it.
  const ics = seasonICS(publicFeed, readApproved());
  await writeFile(ICS, ics);
  console.log(`  wrote season.ics — ${(ics.match(/BEGIN:VEVENT/g) || []).length} public stops`);
  // The sitemap is dated from the feed that was just written, so a new season moves <lastmod> in the
  // same commit instead of waiting for somebody to remember the file exists.
  const sitemap = writeSitemap();
  const dates = sitemap.dates.map((d) => `${d.path} ${d.lastmod || "no date"}`).join(", ");
  console.log(`  ${sitemap.changed ? "wrote" : "kept"} sitemap.xml — ${dates}`);
} catch (err) {
  console.error(`✖ ${err.message}`);
  process.exitCode = 1;
}
