// node --test test/events-data.test.mjs — the season feed is hand-edited in another repo, so the app
// validates it before trusting it: a bad date must become a reported problem, never a wrong countdown.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { assess } from "../scripts/freshness.mjs";

const R = new URL("..", import.meta.url).pathname;
const rd = (f) => readFileSync(R + f, "utf8");
const core = createRequire(import.meta.url)(R + "assets/events-core.js");

const good = (over = {}) => ({
  id: "riverside-2026-12-13",
  name: "Riverside Fall Market",
  status: "booked",
  paid: true,
  date: "2026-12-13",
  start: "11:00",
  end: "15:00",
  venue: "Riverside Artist Square",
  address: "725 Riverside Ave, Jacksonville, FL 32204",
  ...over,
});

const problemsFor = (payload) => core.validateEvents(payload).problems.map((p) => p.problem);

test("a clean feed passes through untouched and in order", () => {
  const feed = [
    good({ id: "a", date: "2026-12-13" }),
    good({ id: "b", date: "2026-12-19", start: "09:00", end: "13:00" }),
    good({ id: "c", date: "2026-12-20", start: "", end: "" }),        // hours not announced yet
    good({ id: "d", date: "2026-12-27", endDate: "2026-12-28" }),     // multi-day
  ];
  const { valid, problems } = core.validateEvents(feed);
  assert.deepEqual(problems, []);
  assert.deepEqual(valid.map((e) => e.id), ["a", "b", "c", "d"]);
  // A raw feed still carries the street address; place() shows only the city.
  assert.equal(core.place(valid[0]), "Riverside Artist Square · Jacksonville, FL");
  assert.doesNotMatch(core.place(valid[0]), /Riverside Ave/);
  // Stripping a parenthetical must not leave a space before the comma it sat next to.
  assert.equal(
    core.place({ venue: "Riverwalk Artist Square (under the bridge), Riverside", city: "Jacksonville, FL" }),
    "Riverwalk Artist Square, Riverside · Jacksonville, FL"
  );
});

test("the projection turns a street address into a city and drops the street", async () => {
  const { project } = await import("../scripts/feed-projection.mjs");
  const [out] = project({ updated: "2026-11-24", timezone: "America/New_York", events: [good()] }).events;
  assert.equal(out.city, "Jacksonville, FL");
  assert.equal(out.address, undefined);
  assert.equal(out.name, "Riverside Fall Market");
  assert.equal(core.place(out), "Riverside Artist Square · Jacksonville, FL", "the projected event renders the same card");
  assert.equal(core.place(good()), "Riverside Artist Square · Jacksonville, FL", "an address-only feed still renders");
});

test("impossible dates are rejected, not silently shifted", () => {
  // isDate() only checks the shape, which is exactly how "2026-02-30" becomes a wrong countdown.
  assert.ok(core.isDate("2026-02-30"), "shape-only helper still says yes — that is why realDate exists");
  assert.equal(core.realDate("2026-02-30"), false);
  assert.equal(core.realDate("2026-13-01"), false);
  assert.equal(core.realDate("2026-04-31"), false);
  assert.equal(core.realDate("3026-12-13"), false);
  assert.equal(core.realDate("2028-02-29"), true);

  assert.match(problemsFor([good({ date: "2026-02-30" })])[0], /date is not a real/);
  assert.match(problemsFor([good({ endDate: "2026-02-30" })])[0], /endDate is not a real/);
});

test("entries that would corrupt the season are dropped and reported", () => {
  const cases = [
    [good({ id: "" }), /missing id/],
    [good({ id: "x", name: "  " }), /missing name/],
    [good({ id: "x", date: "2026-12-27", endDate: "2026-12-20" }), /endDate is before date/],
    [good({ id: "x", start: "15:00", end: "11:00" }), /end time is not after start time/],
    [good({ id: "x", start: "25:00" }), /start is not HH:MM/],
    [good({ id: "x", paid: "yes" }), /paid must be true or false/],
    [good({ id: "x", status: 3 }), /status must be text/],
  ];
  for (const [event, expected] of cases) {
    const { valid, problems } = core.validateEvents([event]);
    assert.equal(valid.length, 0, "should not survive: " + JSON.stringify(event).slice(0, 60));
    assert.equal(problems.length, 1);
    assert.match(problems[0].problem, expected);
    assert.equal(problems[0].index, 0);
  }
});

test("a multi-day stop reads as a range, a one-day stop as a single date", () => {
  // One shared formatter: the landing page, /markets/ and the Circuit app must not disagree about the run.
  assert.equal(core.dateRange(good()), "Sun, Dec 13");
  assert.equal(core.dateRange(good({ endDate: "2026-12-13" })), "Sun, Dec 13", "a same-day endDate is not a range");
  assert.equal(core.dateRange(good({ endDate: "2026-12-15" })), "Sun, Dec 13 – Tue, Dec 15");
  assert.equal(core.dateRange(good({ date: "2026-12-31", endDate: "2027-01-01" })), "Thu, Dec 31, 2026 – Fri, Jan 1, 2027", "across a year both years are printed");
  assert.equal(core.dateRange(good({ endDate: "2026-12-01" })), "Sun, Dec 13", "a reversed endDate never widens the range");
  assert.equal(core.dateRange({}), "");

  // The calendar files carry the same multi-day span, so the button and the page agree.
  assert.match(core.buildICS(good({ endDate: "2026-12-15" })), /RRULE:FREQ=DAILY;COUNT=3/);
  assert.match(core.googleURL(good({ endDate: "2026-12-15" })), /dates=20261213\/20261216/, "a multi-day stop is all-day on Google");
  assert.match(core.googleURL(good()), /dates=20261213T110000\/20261213T150000/, "a one-day stop keeps its hours");
});

test("multi-day stops may end earlier in the day than they start", () => {
  const { valid, problems } = core.validateEvents([good({ start: "18:00", end: "12:00", endDate: "2026-12-14" })]);
  assert.deepEqual(problems, []);
  assert.equal(valid.length, 1);
});

test("duplicates, junk entries and a non-list payload are reported rather than thrown", () => {
  const dup = core.validateEvents([good({ id: "same" }), good({ id: "same" })]);
  assert.equal(dup.valid.length, 1);
  assert.match(dup.problems[0].problem, /duplicate id/);

  const junk = core.validateEvents([good(), null, "nope", 42]);
  assert.equal(junk.valid.length, 1);
  assert.deepEqual(junk.problems.map((p) => p.problem), ["not an event object", "not an event object", "not an event object"]);

  assert.match(core.validateEvents({ nope: true }).problems[0].problem, /not a list of events/);
  assert.deepEqual(core.validateEvents({ events: [good()] }).problems, [], "wrapped feeds are accepted too");
});

test("the feed lives in this repo and every page reads it first", () => {
  // Self-hosted on purpose: the site no longer depends on another repo's raw GitHub URL to know its season.
  const vendored = JSON.parse(rd("data/events.json"));
  assert.deepEqual(problemsFor(vendored), [], "the committed feed must be clean");
  // Pinned to a day inside the season: by the wall clock the last public stop can already be past,
  // and that is the runway check's business, not this one's.
  assert.ok(
    core.pickEvents(core.usableEvents(vendored), { date: "2026-12-05", time: "12:00" }).length >= 1,
    "and must show something while the season is live",
  );

  for (const [page, file] of [["landing", "assets/landing.js"], ["markets", "assets/markets.js"], ["circuit", "circuit/app.js"]]) {
    const src = rd(file);
    const local = src.indexOf("/data/events.json");
    assert.ok(local > 0, page + " must read the vendored feed");
    assert.ok(local < src.indexOf("raw.githubusercontent.com"), page + ": the vendored copy comes first");
  }

  // The worker must recognise the vendored feed (and the collection lookbook) as data, or the app loses its offline copy.
  assert.ok(rd("circuit/sw.js").includes("(events|approved_events|collection)"), "worker treats data/*.json as data");
});

test("the season calendar holds every public stop, one timezone, no streets", async () => {
  const { seasonICS } = await import("../scripts/season-ics.mjs");
  const feed = {
    updated: "2026-11-09",
    events: [
      good({ id: "a", date: "2026-12-13" }),
      good({ id: "b", date: "2026-12-20", endDate: "2026-12-21" }),
      good({ id: "c", date: "2026-12-27", venue: "Hyatt Place", address: "4742 Town Center Pkwy, Jacksonville, FL" }),
      good({ id: "d", date: "2026-12-28", status: "pending", paid: false }),      // allowlisted but not confirmed
      good({ id: "park-street-2026-12-29", name: "Park Street Market", date: "2026-12-29" }), // Luis said no
      good({ id: "old", date: "2026-10-18" }),                                    // past, but part of the season
    ],
  };
  const ics = seasonICS(feed, { ids: ["a", "b", "c", "d", "park-street-2026-12-29", "old"] });

  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /END:VCALENDAR\r\n$/);
  assert.equal((ics.match(/BEGIN:VCALENDAR/g) || []).length, 1, "one calendar, not one per stop");
  assert.equal((ics.match(/BEGIN:VTIMEZONE/g) || []).length, 1, "a calendar carries exactly one timezone block");
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 3, "allowlisted, confirmed stops only");
  assert.match(ics, /UID:a@jaysteeljewelry\.github\.io/);
  assert.match(ics, /UID:old@jaysteeljewelry\.github\.io/, "the subscription is the season, not just the remainder");
  assert.doesNotMatch(ics, /Hyatt|Park Street|Town Center Pkwy|4742/);
  assert.match(ics, /RRULE:FREQ=DAILY;COUNT=2/, "a multi-day stop keeps its span");
  assert.match(ics, /DTSTAMP:20261109T120000Z/, "the feed's own date, so an unchanged feed builds the same file");
  assert.doesNotMatch(ics, /\d{1,6}\s+[A-Z][\w']*\s+(?:Way|St|Ave|Rd)\b/, "no street address in a calendar file");
  // RFC 5545 caps a content line at 75 octets, and unfolding must give back exactly what was written.
  assert.deepEqual(ics.split("\r\n").filter((l) => Buffer.byteLength(l, "utf8") > 75), []);
  assert.match(ics.replace(/\r\n[ \t]/g, ""), /DESCRIPTION:Come find JAY STEEL JEWELRY at Riverside Fall Market\. All our links:/);
});

test("the committed season.ics is exactly what the feed builds", async () => {
  // A static subscription is a generated file; this is the guard that stops it drifting from the feed.
  const { seasonICS, readApproved } = await import("../scripts/season-ics.mjs");
  const feed = JSON.parse(rd("data/events.json"));
  assert.equal(rd("season.ics"), seasonICS(feed, readApproved()), "run `npm run season:ics` after a feed change");

  const ics = rd("season.ics");
  const ids = [...ics.matchAll(/^UID:(.+?)@jaysteeljewelry\.github\.io$/gm)].map((m) => m[1]);
  assert.ok(ids.length >= 1, "a season with no stops is not a usable subscription");
  assert.equal(new Set(ids).size, ids.length, "every stop has its own UID");

  assert.deepEqual(ics.split("\r\n").filter((l) => Buffer.byteLength(l, "utf8") > 75), [], "RFC 5545: fold long lines");
  const publicIds = new Set(core.pickEvents(core.usableEvents(feed), null, readApproved(), { includePast: true }).map((e) => String(e.id)));
  for (const id of ids) assert.ok(publicIds.has(id), id + " is not a public stop");
  const next = core.pickEvents(core.usableEvents(feed), null, readApproved())[0];
  assert.ok(!next || ids.includes(String(next.id)), "the next visible stop must be in the subscription");
});

test("the published feed carries only public fields", async () => {
  // data/events.json is served from this repo, so the internal working rows stay upstream.
  const { PUBLIC_FIELDS, META_FIELDS } = await import("../scripts/feed-projection.mjs");
  const feed = JSON.parse(rd("data/events.json"));
  const raw = rd("data/events.json");

  const allowed = new Set(PUBLIC_FIELDS);
  for (const e of feed.events) {
    for (const k of Object.keys(e)) assert.ok(allowed.has(k), `event ${e.id}: "${k}" is not a public field`);
  }
  const meta = new Set([...META_FIELDS, "events"]);
  for (const k of Object.keys(feed)) assert.ok(meta.has(k), `feed key "${k}" is not public`);

  for (const k of ["notes", "fee", "feeNote", "contact", "nextStep", "payBy", "payHow", "approval", "headsUp", "showInToPay", "setup", "address"]) {
    assert.ok(!new RegExp('"' + k + '"\\s*:').test(raw), `field "${k}" reached the published feed`);
  }
  // The public file is served without auth: a street address there is one search engine away from a map pin.
  assert.ok(feed.events.every((e) => /, FL$/.test(e.city)), "every event carries its city instead");
  assert.equal(feed.events.length, JSON.parse(raw).events.length, "the projection keeps every event");
});

test("every page validates before it filters", () => {
  // Three pages read the same hand-edited feed; all three run the validator before pickEvents, so a typo
  // cannot reach the public site through whichever page happens to be cached.
  for (const [page, file] of [["landing", "assets/landing.js"], ["markets", "assets/markets.js"], ["circuit", "circuit/app.js"]]) {
    const src = rd(file);
    // Only validated entries may reach the filter: either the validator is the argument to pickEvents,
    // or a local holds the validated list that pickEvents reads.
    const direct = /core\.pickEvents\(core\.usableEvents\(/.test(src);
    const aliased = /var [^;\n]*\busable = core\.usableEvents\(/.test(src) && /core\.pickEvents\(usable\b/.test(src);
    assert.ok(direct || aliased, page + " must validate before picking");
  }
});

test("usableEvents keeps the good entries and reports the rest once", () => {
  const warnings = [], warn = console.warn;
  console.warn = (...a) => warnings.push(a.join(" "));
  let kept;
  try {
    kept = core.usableEvents([good(), good({ id: "typo", date: "2026-02-30" })]);
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(kept.map((e) => e.id), ["riverside-2026-12-13"]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /skipped 1 bad event/);
});

test("the worker tags cache answers so the footer cannot claim a sync", () => {
  const sw = rd("circuit/sw.js");
  const app = rd("circuit/app.js");
  assert.match(sw, /headers\.set\("X-Season-Source", "cache"\)/);
  assert.match(sw, /caches\.match\(req\)\.then\(stampCached\)/);
  assert.match(app, /headers\.get\("x-season-source"\) === "cache"/, "app reads the tag");
});

/* ---- freshness: a season that stopped moving must show up, not ship quietly ---------------------- */

const freshFeed = (over = {}) => ({
  updated: "2026-11-09",
  timezone: "America/New_York",
  events: [good()], // Riverside, 2026-12-13, booked + paid -> public
  ...over,
});
// Two public stops far enough apart that the runway check stays quiet: Dec 13 and Jan 16.
const twoStops = (over = {}) =>
  freshFeed({ events: [good(), good({ id: "riverside-2027-01-16", date: "2027-01-16" })], ...over });
const icsBuilt = (stamp, stops = 1) =>
  [
    "BEGIN:VCALENDAR",
    ...Array.from({ length: stops }, (_, i) => ["BEGIN:VEVENT", `UID:${i}@example`, `DTSTAMP:${stamp}`, "END:VEVENT"]).flat(),
    "END:VCALENDAR",
  ].join("\r\n") + "\r\n";

test("a season inside the warn window is quiet", () => {
  const r = assess({ feed: twoStops(), ics: icsBuilt("20261109T120000Z", 2), approved: { ids: [] }, today: "2026-11-18" });
  assert.equal(r.ok, true);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.errors, []);
  assert.equal(r.facts.upcoming, 2);
  assert.equal(r.facts.seasonEnd, "2027-01-16");
});

test("a season that is running out warns while the dates are still ahead", () => {
  // The real shape on Dec 5, 2026: the only public stop ahead is Dec 13.
  const ics = icsBuilt("20261109T120000Z");
  const one = assess({ feed: freshFeed(), ics, approved: { ids: [] }, today: "2026-12-05" });
  assert.equal(one.ok, true, "a short season is a warning, not a broken site");
  assert.match(one.warnings.join(" "), /season runs out in 8 days: only one public stop is ahead/);
  assert.match(one.warnings.join(" "), /riverside-2026-12-13|Riverside Fall Market on 2026-12-13/);
  assert.equal(one.facts.seasonEnd, "2026-12-13");
  assert.equal(one.facts.runway, 8);

  // One stop left is a short runway even when it is weeks away.
  const far = assess({ feed: freshFeed(), ics, approved: { ids: [] }, today: "2026-11-18" });
  assert.match(far.warnings.join(" "), /season runs out in 25 days: only one public stop is ahead/);
  assert.doesNotMatch(far.warnings.join(" "), /events\.json was last updated/, "the feed itself is still fresh");

  // Several stops, but the last one is inside the warn window: the calendar is about to empty.
  const short = freshFeed({ events: [good({ id: "a" }), good({ id: "b", date: "2026-12-20" })] });
  const edge = assess({ feed: short, ics: icsBuilt("20261109T120000Z", 2), approved: { ids: [] }, today: "2026-12-10" });
  assert.equal(edge.ok, true);
  assert.match(edge.warnings.join(" "), /season runs out in 10 days: the last of 2 public stops is ahead/);

  // Two stops with the last one past the window is not news.
  const fine = assess({ feed: twoStops(), ics: icsBuilt("20261109T120000Z", 2), approved: { ids: [] }, today: "2026-11-18" });
  assert.deepEqual(fine.warnings, []);
});

test("the shipped season warns that it runs out on Dec 13", () => {
  const feed = JSON.parse(rd("data/events.json"));
  const r = assess({ feed, ics: rd("season.ics"), approved: JSON.parse(rd("data/approved_events.json")), today: "2026-12-05" });
  assert.equal(r.ok, true);
  assert.match(r.warnings.join(" "), /season runs out in 8 days: only one public stop is ahead/);
  assert.equal(r.facts.seasonEnd, "2026-12-13");
});

test("an old feed is a warning, and a feed that lags upstream is the failure", () => {
  const ics = icsBuilt("20261109T120000Z");
  const warn = assess({ feed: freshFeed(), ics, approved: { ids: [] }, today: "2026-11-25" }); // 16 days
  assert.equal(warn.ok, true, "two weeks plus is a warning, not a red build");
  assert.match(warn.warnings.join(" "), /events\.json was last updated 16 days ago/);

  // A month is still only a warning: the site cannot be fresher than the feed it mirrors.
  const month = assess({ feed: freshFeed(), ics, approved: { ids: [] }, today: "2026-12-10" }); // 31 days
  assert.equal(month.ok, true, "an old date on its own never fails the run");
  assert.match(month.warnings.join(" "), /was last updated 31 days ago/);
  assert.match(month.warnings.join(" "), /season\.ics was built 31 days ago/);

  // Upstream has nothing newer, so the site is as current as its source and says so.
  const same = assess({
    feed: freshFeed(), ics, approved: { ids: [] }, today: "2026-12-10",
    source: { state: "same", day: "2026-11-09" },
  });
  assert.equal(same.ok, true);
  assert.match(same.warnings.join(" "), /upstream has not changed since 2026-11-09/);

  // Upstream moved on and the sync never landed: that is the site's problem, and it fails.
  const behind = assess({
    feed: freshFeed(), ics, approved: { ids: [] }, today: "2026-12-10",
    source: { state: "behind", day: "2026-12-08" },
  });
  assert.equal(behind.ok, false);
  assert.match(behind.errors.join(" "), /upstream has moved to 2026-12-08/);
  assert.match(behind.errors.join(" "), /run npm run sync:events/);
});

test("a lag a few days old is not news, and a source that cannot be read is not a failure", () => {
  const quiet = assess({
    feed: twoStops(), ics: icsBuilt("20261109T120000Z", 2), approved: { ids: [] }, today: "2026-11-14",
    source: { state: "behind", day: "2026-11-12" },
  }); // 5 days
  assert.equal(quiet.ok, true);
  assert.deepEqual(quiet.warnings, [], "inside the warn window a lag is not worth a note");

  const unread = assess({
    feed: freshFeed(), ics: icsBuilt("20261109T120000Z"), approved: { ids: [] }, today: "2026-12-10",
    source: { state: "unknown", day: "", detail: "raw.githubusercontent.com -> HTTP 503" },
  }); // 31 days
  assert.equal(unread.ok, true, "a network read that failed is not the site's fault");
  assert.match(unread.warnings.join(" "), /upstream could not be read/);
});

test("the shipped feed is compared to upstream by date and by content", async () => {
  const { compareSource } = await import("../scripts/freshness.mjs");
  const { project } = await import("../scripts/feed-projection.mjs");
  const upstream = { updated: "2026-11-09", timezone: "America/New_York", events: [good()] };
  const shipped = project(upstream);

  assert.equal(compareSource(shipped, upstream).state, "same", "the projected copy is what the sync would write");
  assert.equal(compareSource(shipped, { ...upstream, updated: "2026-11-12" }).state, "behind");
  assert.equal(compareSource(shipped, { ...upstream, updated: "2026-11-01" }).state, "ahead", "a hand edit is not a sync failure");

  const changed = compareSource(shipped, { ...upstream, events: [good({ date: "2026-12-20" })] });
  assert.equal(changed.state, "behind", "a changed row is caught even without a new stamp");
  assert.match(changed.detail, /different events/);

  assert.equal(compareSource(shipped, { ...upstream, updated: "" }).state, "unknown");
});

test("a season.ics that stopped refreshing is an error, not a warning", () => {
  const lag = assess({
    feed: freshFeed({ updated: "2026-12-01" }),
    ics: icsBuilt("20261109T120000Z"),
    approved: { ids: [] },
    today: "2026-12-02",
  });
  assert.equal(lag.ok, false);
  assert.match(lag.errors.join(" "), /season\.ics is dated 2026-11-09 but the feed is 2026-12-01/);

  const short = assess({ feed: freshFeed(), ics: icsBuilt("20261109T120000Z", 0), approved: { ids: [] }, today: "2026-11-10" });
  assert.equal(short.ok, false);
  assert.match(short.errors.join(" "), /lists 0 stop\(s\) but the feed has 1/);
});

test("a recent feed whose last stop has passed still fails", () => {
  const feed = freshFeed({ updated: "2027-02-01", events: [good({ date: "2026-12-13" })] });
  const r = assess({ feed, ics: icsBuilt("20270201T120000Z"), approved: { ids: [] }, today: "2027-02-05" });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(" "), /no season left to show/);
});

test("the shipped feed and calendar agree right now", () => {
  const feed = JSON.parse(rd("data/events.json"));
  const r = assess({ feed, ics: rd("season.ics"), approved: JSON.parse(rd("data/approved_events.json")), today: "2026-11-25" });
  assert.deepEqual(r.errors, []);
  assert.equal(r.facts.stops, r.facts.feedStops);
});

test("the season subscription points at the page and reminds subscribers the evening before", async () => {
  const { seasonICS } = await import("../scripts/season-ics.mjs");
  const feed = {
    updated: "2026-11-09",
    events: [good({ id: "a", date: "2026-12-13" }), good({ id: "b", date: "2026-12-20", start: "", end: "" })],
  };
  const ics = seasonICS(feed, { ids: ["a", "b"] });
  const flat = ics.replace(/\r\n[ \t]/g, "");

  // A subscriber already has the calendar; sending them back to the file is a dead end.
  assert.doesNotMatch(ics, /season\.ics/, "no event may link to the calendar file itself");
  assert.equal((flat.match(/URL:https:\/\/jaysteeljewelry\.github\.io\//gm) || []).length, 2);
  assert.ok(!ics.includes("/links/"), "the old /links/ page is never referenced");

  assert.equal((ics.match(/BEGIN:VALARM/g) || []).length, 2, "one reminder per stop");
  assert.equal((flat.match(/ACTION:DISPLAY/g) || []).length, 2);
  // 11:00 minus 16 h is 19:00 the evening before; a date-only stop starts at midnight, so 5 h.
  assert.match(ics, /TRIGGER:-PT16H\r\n/);
  assert.match(ics, /TRIGGER:-PT5H\r\n/);
  assert.match(flat, /DESCRIPTION:JAY STEEL JEWELRY at Riverside Fall Market tomorrow at 11 AM – 3 PM/);
  assert.doesNotMatch(flat, /TRIGGER:\.|TRIGGER;VALUE=DATE-TIME/, "a relative trigger stays right in local time");

  // A single downloaded stop is not a subscription, so it does not get one.
  assert.doesNotMatch(core.buildICS(good({ id: "a", date: "2026-12-13" })), /VALARM/);
});

test("a latest post that stopped updating shows up, on the feed's own thresholds", () => {
  const pair = (today) => ({
    feed: freshFeed({ updated: today, events: [good({ date: "2027-06-13" }), good({ id: "riverside-2027-07-11", date: "2027-07-11" })] }),
    ics: icsBuilt(today.replace(/-/g, "") + "T120000Z", 2),
    approved: { ids: [] },
  });
  const post = { updated_at: "2026-11-12T05:06:46Z", latest: { date: "2026-11-11T18:09:04Z", caption: "…" } };

  const quiet = assess({ ...pair("2026-11-21"), post, today: "2026-11-21" }); // 10 days
  assert.equal(quiet.ok, true);
  assert.deepEqual(quiet.warnings, [], "inside the warn window is quiet");
  assert.equal(quiet.facts.post, "2026-11-11");

  const edge = assess({ ...pair("2026-11-25"), post, today: "2026-11-25" }); // exactly 14 days
  assert.match(edge.warnings.join(" "), /14 days ago/, "the day it turns two weeks old is the day it speaks");

  const warn = assess({ ...pair("2026-11-27"), post, today: "2026-11-27" }); // 16 days
  assert.equal(warn.ok, true, "a stale post is a warning first, like the feed");
  assert.match(warn.warnings.join(" "), /latest_post\.json is showing a post from 2026-11-11, 16 days ago/);
  assert.match(warn.warnings.join(" "), /updater has stopped/);

  const fail = assess({ ...pair("2026-12-12"), post, today: "2026-12-12" }); // 31 days
  assert.equal(fail.ok, false);
  assert.match(fail.errors.join(" "), /home page is still promoting it/);

  // No post at all is a valid state: the page says "Follow @JaySteelJewelry".
  const none = assess({ ...pair("2026-11-27"), post: { latest: null }, today: "2026-11-27" });
  assert.equal(none.ok, true);
  assert.deepEqual(none.warnings, []);
  assert.equal(none.facts.post, "");
});
