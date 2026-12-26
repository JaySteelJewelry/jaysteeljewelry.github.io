#!/usr/bin/env node
/* Season freshness: are the dates this site ships still true?  node scripts/freshness.mjs
   A frozen season does not break anything — the pages keep answering 200 and the calendar keeps
   parsing — it just quietly keeps serving last month's dates. Nothing else in the pipeline notices:
   `check:events` says the rows are well-formed, /season.ics is byte-identical to a fresh build of the
   same old feed, and the smoke test is happy because the site is up. This is the check that notices.

   Three ways the season can go stale, and one way it runs out:
     1. the vendored feed stopped moving — the daily sync is paused, or upstream stopped changing it,
     2. /season.ics stopped being rebuilt (so it lags the feed it is supposed to be generated from),
     3. the feed is fresh but has run out of dates, so every stop is in the past,
     4. the feed is current but nearly out of dates — the pages are about to have nothing to show, and
        waiting until the last stop is a month past is too late to be useful. That one only warns: when
        only one public stop is ahead, or the last one falls inside the warn window.

   The site cannot be fresher than the feed it mirrors, so an old date on its own is never a failure.
   Once the age is worth explaining, the check reads upstream and compares: if the shipped feed is
   what upstream has, the run stays green and says the source has not moved; if the shipped feed
   lags upstream, the season sync has stopped landing and the run fails. Two weeks is when the check
   starts talking, a month is when a lag behind upstream becomes a failure — and both are overridable
   (FRESH_WARN_DAYS / FRESH_FAIL_DAYS) so a quiet stretch is a decision, not a mystery.
   The same thresholds drive the warnings in scripts/smoke.mjs, so the local run, the daily workflow
   and the post-deploy check cannot disagree about what "old" means.

   It ages data/latest_post.json with the same numbers. That file is valid JSON and the home page
   renders whatever it contains, so a post from a fortnight ago advertising a market that already
   happened looks exactly like a fresh one — and nothing else in the pipeline reads its date.

   Exits 1 on a real problem, 0 on warnings only. Under GitHub Actions it also writes ::warning::/::error::
   annotations and a step summary, so an old season shows up on the run itself instead of only in a log. */

import { appendFile, readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { sourceURL } from "./feed-projection.mjs";

const R = new URL("../", import.meta.url);
const core = createRequire(import.meta.url)("../assets/events-core.js");

export const WARN_DAYS = Number(process.env.FRESH_WARN_DAYS || 14);
export const FAIL_DAYS = Number(process.env.FRESH_FAIL_DAYS || 30);

/** Today in Eastern time — the same clock the pages and the feed dates use. */
export const todayET = (d) => core.nowET(d).date;

/* "2026-11-09", "20261109T120000Z" and "2026-11-09T12:00:00Z" all mean the same day to a reader. */
function ymd(value) {
  const s = String(value == null ? "" : value).replace(/\D/g, "");
  return s.length >= 8 ? s.slice(0, 4) + "-" + s.slice(4, 6) + "-" + s.slice(6, 8) : "";
}

/** The day the feed says it was updated — the only honest "as of" a feed has. */
export function feedAsOf(feed) {
  return ymd(feed && feed.updated);
}

/** The day the collection lookbook says it was updated — the date the collection page renders from. */
export function collectionAsOf(collection) {
  return ymd(collection && collection.updated);
}

/** The row a visitor sees: enough to tell whether the vendored copy is still the same season, without
    caring about the internal fields (notes, fees, contacts) upstream keeps for itself. A raw row
    carries an address and a published one a city; cityOf reads either. */
function feedShape(payload) {
  const list = Array.isArray(payload) ? payload : (payload && payload.events) || [];
  return list
    .map((e) =>
      [
        e && e.id,
        e && e.name,
        e && e.date,
        (e && e.endDate) || "",
        (e && e.start) || "",
        (e && e.end) || "",
        (e && e.status) || "",
        (e && e.paid) === true ? "paid" : "",
        (e && e.venue) || "",
        core.cityOf(e || {}),
      ].join("~"),
    )
    .sort()
    .join("|");
}

/** Does the shipped feed mirror upstream? Pure, so the two payloads can be handed in by a test.
    "behind" means the daily sync still has something to publish; "same"/"ahead" mean it does not. */
export function compareSource(local, upstream) {
  const theirs = feedAsOf(upstream);
  if (!theirs) return { state: "unknown", day: "", detail: "upstream has no `updated` date" };
  const ours = feedAsOf(local);
  if (theirs > ours) return { state: "behind", day: theirs, detail: "" };
  if (theirs < ours) return { state: "ahead", day: theirs, detail: "" };
  // A row can change without the stamp moving: the sync's job is the content, so compare that too.
  if (feedShape(local) !== feedShape(upstream)) {
    return { state: "behind", day: theirs, detail: "same updated date, different events" };
  }
  return { state: "same", day: theirs, detail: "" };
}

/** The day /season.ics was built: the newest DTSTAMP in the file (all VEVENTs share it). */
export function seasonAsOf(ics) {
  return (
    String(ics || "")
      .split(/\r?\n/)
      .filter((line) => line.indexOf("DTSTAMP:") === 0)
      .map((line) => ymd(line.slice(8)))
      .filter(Boolean)
      .sort()
      .pop() || ""
  );
}

/** The day the home page's latest post was published — or, failing that, when the updater last ran.
    `latest_post.json` is valid JSON at any age, so the post's own date is the only honest "as of". */
export function postAsOf(post) {
  const p = post && post.latest;
  return ymd(p && p.date) || ymd(post && post.updated_at);
}

/** How many stops the calendar actually carries — compared against the feed, never trusted alone. */
export function stopsInIcs(ics) {
  return String(ics || "")
    .split(/\r?\n/)
    .filter((line) => line === "BEGIN:VEVENT").length;
}

export function ageDays(stamp, today) {
  return stamp ? core.daysBetween(stamp, today) : NaN;
}

/** The day a stop ends: a multi-day stop ends on endDate, a one-day stop on its date. */
function endDay(e) {
  return core.isDate(e.endDate) && e.endDate > e.date ? e.endDate : e.date;
}

/** The last day the season reaches, across every usable row (a multi-day stop ends on endDate). */
export function lastStopDate(feed) {
  let last = "";
  core.usableEvents(feed).forEach((e) => {
    const end = endDay(e);
    if (e.date && end > last) last = end;
  });
  return last;
}

/** Judge the two shipped files. Pure: pass `today` in tests and nothing depends on the wall clock. */
export function assess(opts) {
  const o = opts || {};
  const warnDays = o.warnDays == null ? WARN_DAYS : o.warnDays;
  const failDays = o.failDays == null ? FAIL_DAYS : o.failDays;
  const today = o.today || todayET(o.now);
  const errors = [];
  const warnings = [];

  const feedDay = feedAsOf(o.feed);
  const icsDay = seasonAsOf(o.ics);
  const age = (day) => ageDays(day, today);
  // A feed the owner edits in Studio has no upstream to lag behind; its age is still reported.
  const studioManaged = !!(o.feed && o.feed.managedBy === "studio");

  // 1. Is the feed itself moving — and is what ships what upstream actually has?
  const feedAge = age(feedDay);
  const src = o.source || null;
  const behind = !!(src && src.state === "behind");
  const mirrored = !!(src && (src.state === "same" || src.state === "ahead"));
  if (!feedDay) {
    errors.push("data/events.json has no `updated` date, so there is no way to tell how old it is.");
  } else if (behind && feedAge >= warnDays) {
    // The vendored copy is behind the feed it mirrors, so the daily sync has stopped landing. That is
    // the site's problem whatever the age — but it only earns red once it has been stuck a while.
    const why = src.detail
      ? `the site ships data/events.json updated ${feedDay} but upstream differs (${src.detail})`
      : `the site ships data/events.json updated ${feedDay} but upstream has moved to ${src.day}`;
    (feedAge >= failDays ? errors : warnings).push(`${why} — run npm run sync:events.`);
  } else if (feedAge >= failDays) {
    // Old, but the site cannot be fresher than its source: say it loudly, do not fail the run.
    warnings.push(
      studioManaged
        ? `data/events.json was last edited in Studio ${feedAge} days ago (${feedDay}) — add or refresh stops in Studio to keep the season current.`
        : mirrored
        ? `data/events.json was last updated ${feedAge} days ago (${feedDay}) — upstream has not changed since ${src.day}, so the site cannot be fresher than the feed it mirrors.`
        : src
          ? `data/events.json was last updated ${feedAge} days ago (${feedDay}) and upstream could not be read, so the sync may be behind${src.detail ? ` (${src.detail})` : ""}.`
          : `data/events.json was last updated ${feedAge} days ago (${feedDay}) — nothing has compared it to upstream, so it may be frozen.`,
    );
  } else if (feedAge >= warnDays) {
    warnings.push(
      studioManaged
        ? `data/events.json was last edited in Studio ${feedAge} days ago (${feedDay}) — the season is as current as your last publish in Studio.`
        : mirrored
          ? `data/events.json was last updated ${feedAge} days ago (${feedDay}) — upstream has not changed since, so there is nothing for the sync to pick up.`
          : `data/events.json was last updated ${feedAge} days ago (${feedDay}) — the daily sync has not changed it in over ${warnDays} days.`,
    );
  }

  // 2. Is the subscription being rebuilt? It is built from the feed, so its own age is the feed's age
  //    seen one file over — a calendar that lags its feed is the error, below.
  if (!icsDay) {
    errors.push("season.ics has no DTSTAMP, so there is no way to tell when it was built.");
  } else if (age(icsDay) >= warnDays) {
    warnings.push(
      `season.ics was built ${age(icsDay)} days ago (${icsDay}) — subscribers keep seeing the same season until the feed moves.`,
    );
  }

  // 3. Does the calendar match the feed it is generated from?
  if (feedDay && icsDay && icsDay < feedDay) {
    errors.push(
      `season.ics is dated ${icsDay} but the feed is ${feedDay}: it did not refresh with the feed. Run npm run season:ics.`,
    );
  }
  const wantStops = core.pickEvents(core.usableEvents(o.feed), null, o.approved, { includePast: true }).length;
  const haveStops = stopsInIcs(o.ics);
  if (wantStops !== haveStops) {
    errors.push(
      `season.ics lists ${haveStops} stop(s) but the feed has ${wantStops}: the calendar lags the feed. Run npm run season:ics.`,
    );
  }

  // 4. Are there still dates ahead — and enough of them? A freshly-written feed full of last month's
  // markets reads as new. A short season breaks nothing either, but once the last stop passes the pages
  // have nothing to show, so say it while dates are still ahead: one stop left, or the last public stop
  // inside the warn window. The clock follows `today`, so a pinned date in a test judges the season on
  // that day, not on the wall.
  const clock = o.now || { date: today, time: "23:59" };
  const upcoming = core.pickEvents(o.feed, clock, o.approved);
  const ahead = upcoming.length;
  // "The last public stop" must mean one the site actually shows, not the last row in the feed: the
  // feed keeps unapproved and unpaid dates months past the final public one.
  const publicStops = core.pickEvents(o.feed, null, o.approved, { includePast: true });
  const last = publicStops.length ? endDay(publicStops[publicStops.length - 1]) : "";
  let seasonEnd = "";
  let runway = NaN;
  if (!ahead) {
    const past = last ? core.daysBetween(last, today) : NaN;
    if (past >= failDays) {
      errors.push(`the last public stop was ${last}, ${past} days ago — there is no season left to show.`);
    } else {
      warnings.push(`no public stops are ahead of today${last ? ` (the last one was ${last})` : ""}.`);
    }
  } else {
    const final = upcoming[ahead - 1];
    seasonEnd = endDay(final);
    runway = core.daysBetween(today, seasonEnd);
    if (ahead === 1 || runway <= warnDays) {
      const when = runway <= 0 ? "today" : `in ${runway} day${runway === 1 ? "" : "s"}`;
      const where = `${final.name} on ${final.date}`;
      warnings.push(
        ahead === 1
          ? `the season runs out ${when}: only one public stop is ahead (${where}). After it the pages have nothing to show until new dates are published.`
          : `the season runs out ${when}: the last of ${ahead} public stops is ahead (${where}). Publish new dates before then.`,
      );
    }
  }

  // 5. Is the home page still promoting something? A two-week-old post advertising a market that has
  //    already happened reads as current, because the file never changes when the updater stops.
  const showsPost = !!(o.post && o.post.latest);
  const postDay = postAsOf(o.post);
  if (showsPost && !postDay) {
    errors.push("data/latest_post.json has no post date, so there is no way to tell how old the home page's post is.");
  } else if (postDay && age(postDay) >= failDays) {
    errors.push(
      `data/latest_post.json is showing a post from ${postDay}, ${age(postDay)} days ago: the home page is still promoting it.`,
    );
  } else if (postDay && age(postDay) >= warnDays) {
    warnings.push(
      `data/latest_post.json is showing a post from ${postDay}, ${age(postDay)} days ago — the latest-post updater has stopped, or nothing new has come through.`,
    );
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    facts: {
      today,
      warnDays,
      failDays,
      feed: feedDay,
      feedAge,
      source: src ? src.state : "unchecked",
      upstream: src ? src.day : "",
      season: icsDay,
      seasonAge: age(icsDay),
      stops: haveStops,
      feedStops: wantStops,
      upcoming: ahead,
      lastStop: last,
      seasonEnd,
      runway,
      post: postDay,
      postAge: age(postDay),
      showsPost,
    },
  };
}

/* What upstream has right now. This is the only way to tell "the site is old" from "the source is old",
   and it is never fatal: if it cannot be read the age is still reported, just unattributed. */
async function readSource(local) {
  const url = sourceURL();
  try {
    const res = await fetch(url, { headers: { "cache-control": "no-cache" } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return compareSource(local, await res.json());
  } catch (err) {
    return { state: "unknown", day: "", detail: `${url.replace(/^https?:\/\//, "")} -> ${err.message}` };
  }
}

function annotate(level, message) {
  if (!process.env.GITHUB_ACTIONS) return;
  console.log(`::${level}::${String(message).replace(/%/g, "%25").replace(/\r?\n/g, "%0A")}`);
}

async function main() {
  const read = (p) => readFile(new URL(p, R), "utf8");
  let feed, ics, approved, post;
  try {
    feed = JSON.parse(await read("data/events.json"));
  } catch (e) {
    console.error(`✖ data/events.json: ${e.message}`);
    process.exitCode = 1;
    return;
  }
  try {
    ics = await read("season.ics");
  } catch (e) {
    console.error(`✖ season.ics: ${e.message}`);
    process.exitCode = 1;
    return;
  }
  // A missing allowlist only loses the extra ids; the approval/paid rule still applies.
  try {
    approved = JSON.parse(await read("data/approved_events.json"));
  } catch (e) {
    approved = { ids: [] };
  }
  // No latest-post file at all is a valid state: the home page then says "Follow @JaySteelJewelry".
  // Anything else — unreadable, invalid JSON — silently drops a section of the home page, so it fails.
  try {
    post = JSON.parse(await read("data/latest_post.json"));
  } catch (e) {
    if (e.code !== "ENOENT") {
      console.error(`✖ data/latest_post.json: ${e.message}`);
      process.exitCode = 1;
      return;
    }
  }

  const feedDay = feedAsOf(feed);
  const feedAge = ageDays(feedDay, todayET());
  // Comparing costs a network read, so it only happens once the age is worth explaining — and never for
  // a Studio-managed feed, which has no upstream to lag behind.
  const source = feed && feed.managedBy !== "studio" && Number.isFinite(feedAge) && feedAge >= WARN_DAYS ? await readSource(feed) : null;

  const report = assess({ feed, ics, approved, post, source });
  const f = report.facts;
  const ageText = (n) => (Number.isFinite(n) ? `${n} day${n === 1 ? "" : "s"} old` : "age unknown");

  console.log(`season freshness — ${f.today}`);
  console.log(`  feed      ${f.feed || "no date"} (${ageText(f.feedAge)})`);
  const upstreamText = f.source === "unchecked" ? "not compared" : f.upstream ? `${f.upstream} (${f.source})` : "unreachable";
  console.log(`  upstream  ${upstreamText}`);
  console.log(
    `  calendar  ${f.season || "no date"} (${ageText(f.seasonAge)}) — ${f.stops} stop(s), ${f.upcoming} ahead${f.seasonEnd ? `, last on ${f.seasonEnd}` : ""}`,
  );
  console.log(`  post      ${f.post ? `${f.post} (${ageText(f.postAge)})` : "none on the page"}`);
  for (const w of report.warnings) {
    console.log(`  ⚠ ${w}`);
    annotate("warning", w);
  }
  for (const e of report.errors) {
    console.log(`  ✖ ${e}`);
    annotate("error", e);
  }
  if (report.ok) {
    console.log(
      report.warnings.length
        ? `  OK — nothing broken; ${report.warnings.length} warning(s) above. An old date only fails the run when the feed lags upstream.`
        : "  OK — nothing the site shows is stale.",
    );
  }

  if (process.env.GITHUB_STEP_SUMMARY) {
    const lines = [
      `## Season freshness — ${report.ok ? "OK" : "STALE"}`,
      "",
      "| | value |",
      "| --- | --- |",
      `| today | ${f.today} |`,
      `| feed updated | ${f.feed || "—"} (${ageText(f.feedAge)}) |`,
      `| upstream feed | ${f.upstream ? `${f.upstream} (${f.source})` : f.source === "unchecked" ? "not compared" : "unreachable"} |`,
      `| season.ics built | ${f.season || "—"} (${ageText(f.seasonAge)}) |`,
      `| latest post | ${f.post || "—"} (${f.showsPost ? ageText(f.postAge) : "none"}) |`,
      `| stops in calendar / in feed | ${f.stops} / ${f.feedStops} |`,
      `| stops ahead | ${f.upcoming} |`,
      `| public season ends | ${f.seasonEnd ? `${f.seasonEnd} (${f.runway} day${f.runway === 1 ? "" : "s"} left)` : "—"} |`,
    ];
    if (report.errors.length) lines.push("", "**Problems**", ...report.errors.map((e) => `- ${e}`));
    if (report.warnings.length) lines.push("", "Warnings", ...report.warnings.map((w) => `- ${w}`));
    await appendFile(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");
  }

  process.exitCode = report.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
