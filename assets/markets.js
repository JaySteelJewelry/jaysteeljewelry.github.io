/* JAY STEEL JEWELRY — the /markets/ page.
   One page for the whole season: the next stop, every upcoming date, the complete archive of public stops
   that already happened, and calendar / email next steps. Public rules live in /assets/events-core.js. */
(function (root) {
  "use strict";
  var core = (typeof module !== "undefined" && module.exports) ? require("./events-core.js") : root.JSJEvents;
  var SOURCES = [
    "/data/events.json",
    "https://raw.githubusercontent.com/JaySteelJewelry/jaysteel-market-logistics-app/main/data/events.json",
    "https://jaysteeljewelry.github.io/jaysteel-market-logistics-app/data/events.json"
  ];
  var APPROVED = [
    "/data/approved_events.json",
    "https://raw.githubusercontent.com/JaySteelJewelry/jaysteeljewelry.github.io/main/data/approved_events.json"
  ];
  var MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  var DOC = typeof document !== "undefined" ? document : null;
  var mailLink = DOC && DOC.querySelector('.sfoot__links a[href^="mailto:"]');
  var TO = (mailLink && mailLink.href.replace(/^mailto:/, "").split("?")[0]) || "jaysteeljewelry@gmail.com";

  /* ---------- pure helpers (tested without a DOM) ---------- */

  /** A maps search for venue + city. Never the street address. */
  function mapsURL(e) {
    var q = String(core.place(e, ", ") || "").trim() || "Jacksonville, FL";
    return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(q);
  }

  /** "Today", "Tomorrow" or "In N days" for the next stop, compared in Eastern wall-clock terms. */
  function countdownLabel(now, e) {
    var days = core.daysBetween(now.date, e.date);
    if (days <= 0) return "Today";
    if (days === 1) return "Tomorrow";
    return "In " + days + " days";
  }

  /** Split public stops into { upcoming, past, seasonYear, updated } using the shared rules. */
  function seasonView(feed, approved, now) {
    var clock = now || core.nowET();
    var usable = core.usableEvents(feed);
    var upcoming = core.pickEvents(usable, clock, approved);
    var past = core.pickPast(usable, clock, approved, 0);
    return {
      upcoming: upcoming,
      past: past,
      seasonYear: past.length ? past[0].date.slice(0, 4) : (upcoming.length ? upcoming[upcoming.length - 1].date.slice(0, 4) : ""),
      updated: (feed && core.isDate(String(feed.updated || "").slice(0, 10)) ? String(feed.updated).slice(0, 10) : "")
    };
  }

  var api = { mapsURL: mapsURL, countdownLabel: countdownLabel, seasonView: seasonView, buildICS: core.buildICS };
  if (typeof module !== "undefined" && module.exports) { module.exports = api; return; }

  /* ---------- DOM ---------- */

  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function svg(d) {
    var ns = "http://www.w3.org/2000/svg", s = document.createElementNS(ns, "svg"), p = document.createElementNS(ns, "path");
    s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true"); p.setAttribute("d", d); s.appendChild(p); return s;
  }
  var CAL = "M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM12 12v5M9.5 14.5h5";
  var PIN = "M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z";
  var ARROW = "M5 12h14M13 6l6 6-6 6";

  function removeSchema() {
    var old = document.getElementById("jsj-event"); if (old) old.parentNode.removeChild(old);
  }
  function addSchema(e) {
    removeSchema();
    var s = document.createElement("script"); s.type = "application/ld+json"; s.id = "jsj-event";
    s.textContent = JSON.stringify(core.eventSchema(e)); document.head.appendChild(s);
  }

  function addToCalendar(e) {
    var a = el("a", "btn btn--gold btn--sm");
    a.href = "data:text/calendar;charset=utf-8," + encodeURIComponent(core.buildICS(e, "https://jaysteeljewelry.github.io/markets/"));
    a.setAttribute("download", "jay-steel-" + (e.id || core.compact(e.date)) + ".ics");
    a.appendChild(svg(CAL)); a.appendChild(el("span", null, "Add to calendar"));
    return a;
  }
  function directions(e) {
    var a = el("a", "btn btn--line btn--sm");
    a.href = mapsURL(e); a.target = "_blank"; a.rel = "noopener noreferrer";
    a.setAttribute("aria-label", "Directions to " + core.displayName(e.name) + " (opens in a new tab)");
    a.appendChild(svg(PIN)); a.appendChild(el("span", null, "Directions"));
    return a;
  }

  function dateTile(e) {
    var d = new Date(e.date + "T12:00:00Z");
    var tile = el("div", "nm__date"); tile.setAttribute("aria-hidden", "true");
    tile.appendChild(el("span", "nm__dow", DOW[d.getUTCDay()]));
    tile.appendChild(el("span", "nm__day", String(d.getUTCDate())));
    tile.appendChild(el("span", "nm__mon", MON[d.getUTCMonth()]));
    return tile;
  }

  function renderNext(box, view, clock) {
    box.textContent = ""; box.setAttribute("aria-busy", "false");
    var e = view.upcoming[0];
    if (!e) {
      removeSchema();
      var off = el("div", "offseason");
      off.appendChild(el("p", "eyebrow", "Season update"));
      off.appendChild(el("h2", "offseason__title", view.seasonYear ? "The " + view.seasonYear + " season has wrapped." : "New dates are coming soon."));
      off.appendChild(el("p", "offseason__copy", view.past.length
        ? view.past.length + " public stops are in the books, from Jacksonville to the towns around it. New dates are being confirmed now — join the list and we'll tell you where we'll be next."
        : "New dates are being confirmed now. Join the list and we'll tell you where we'll be next."));
      var acts = el("div", "offseason__actions");
      var mail = el("a", "btn btn--gold"); mail.href = "#notify"; mail.textContent = "Get dates by email"; acts.appendChild(mail);
      var archiveLink = el("a", "btn btn--line"); archiveLink.href = "#archive"; archiveLink.textContent = "See where we've been"; acts.appendChild(archiveLink);
      off.appendChild(acts);
      box.appendChild(off);
      return;
    }
    var card = el("div", "card nm");
    card.appendChild(dateTile(e));
    var body = el("div", "nm__body"), top = el("div", "nm__top");
    top.appendChild(el("span", "nm__soon", "Next stop"));
    top.appendChild(el("span", "nm__count", countdownLabel(clock, e) + " · " + core.dateRange(e)));
    body.appendChild(top);
    body.appendChild(el("h2", "nm__name", core.displayName(e.name)));
    var pl = core.place(e); if (pl) body.appendChild(el("p", "nm__meta", pl));
    body.appendChild(el("p", "nm__when", core.hours(e)));
    var bars = el("div", "nm__actions");
    bars.appendChild(addToCalendar(e)); bars.appendChild(directions(e));
    body.appendChild(bars);
    card.appendChild(body);
    box.appendChild(card);
    addSchema(e);
  }

  function stopRow(e, isNext) {
    var li = el("li", "stop-row" + (isNext ? " stop-row--next" : ""));
    var d = new Date(e.date + "T12:00:00Z");
    var tile = el("div", "stop-row__date"); tile.setAttribute("aria-hidden", "true");
    tile.appendChild(el("span", "stop-row__dow", DOW[d.getUTCDay()]));
    tile.appendChild(el("span", "stop-row__day", String(d.getUTCDate())));
    tile.appendChild(el("span", "stop-row__mon", MON[d.getUTCMonth()]));
    var body = el("div", "stop-row__body");
    body.appendChild(el("h3", "stop-row__name", core.displayName(e.name)));
    var when = core.dateRange(e) + " · " + core.hours(e);
    body.appendChild(el("p", "stop-row__meta", when));
    var pl = core.place(e); if (pl) body.appendChild(el("p", "stop-row__meta", pl));
    li.appendChild(tile); li.appendChild(body);
    var acts = el("div", "stop-row__actions");
    acts.appendChild(addToCalendar(e)); acts.appendChild(directions(e));
    li.appendChild(acts);
    return li;
  }

  function renderUpcoming(box, emptyNote, view, clock) {
    box.textContent = "";
    if (!view.upcoming.length) {
      emptyNote.hidden = false;
      emptyNote.textContent = "No public dates are ahead right now. Join the email list below and we'll tell you the moment new stops are confirmed.";
      return;
    }
    emptyNote.hidden = true;
    view.upcoming.forEach(function (e, i) { box.appendChild(stopRow(e, i === 0)); });
  }

  function renderArchive(box, view) {
    box.textContent = "";
    view.past.forEach(function (e) {
      var li = el("li", "archive__row");
      li.appendChild(el("span", "archive__date", core.dateRange(e)));
      var body = el("div");
      body.appendChild(el("p", "archive__name", core.displayName(e.name)));
      var bits = [];
      var pl = core.place(e); if (pl) bits.push(pl);
      if (core.isTime(e.start) || core.isTime(e.end)) bits.push(core.hours(e));
      body.appendChild(el("p", "archive__meta", bits.join(" · ")));
      li.appendChild(body);
      box.appendChild(li);
    });
  }

  function getJSON(urls, i) {
    i = i || 0; if (i >= urls.length) return Promise.reject(new Error("unavailable"));
    var u = urls[i] + (urls[i].indexOf("?") === -1 ? "?" : "&") + "t=" + Date.now();
    var ctl = root.AbortController ? new AbortController() : null, tm = setTimeout(function () { if (ctl) ctl.abort(); }, 8000);
    return fetch(u, { cache: "no-store", signal: ctl ? ctl.signal : undefined })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (data) { clearTimeout(tm); return data; },
        function () { clearTimeout(tm); return getJSON(urls, i + 1); });
  }

  var yr = document.getElementById("yr"); if (yr) yr.textContent = String(new Date().getFullYear());
  var nextBox = document.getElementById("next-market");
  if (!nextBox) return;
  var list = document.getElementById("upcoming-list"), emptyNote = document.getElementById("upcoming-empty");
  var archive = document.getElementById("past-list"), pastCount = document.getElementById("past-count");
  var archiveHead = document.getElementById("archive-title"), archiveNote = document.getElementById("archive-note");
  var updatedNote = document.getElementById("season-updated");

  /* Replace the "Loading the season…" rows so a failed or unsupported fetch never looks unfinished. */
  function renderUnavailable(message) {
    if (list) {
      list.textContent = "";
      var row = el("li", "stop-row"); row.appendChild(el("p", "stop-row__meta", message)); list.appendChild(row);
    }
    if (archive) {
      archive.textContent = "";
      var past = el("li", "archive__row"); past.appendChild(el("p", "archive__meta", message)); archive.appendChild(past);
    }
    if (emptyNote) { emptyNote.hidden = true; emptyNote.textContent = ""; }
    if (pastCount) pastCount.textContent = "";
    if (archiveHead) archiveHead.textContent = "The season";
    if (archiveNote) archiveNote.textContent = "The season archive didn't load just now. Please try again in a moment.";
  }
  function feedError() {
    nextBox.textContent = ""; nextBox.setAttribute("aria-busy", "false");
    nextBox.appendChild(el("p", "nm__state", "We couldn't load the season just now. Email " + TO + " or check Instagram for dates."));
    renderUnavailable("The season feed didn't load. Please try again in a moment.");
  }

  var loaded = null, shownKey = "";
  /* Paint the season for the current Eastern clock; skip the DOM when nothing the page shows has changed. */
  function paint(force) {
    if (!loaded) return;
    var clock = core.nowET(), view = seasonView(loaded.feed, loaded.approved, clock);
    var key = view.upcoming.map(function (e) { return String(e.id); }).join(",") + "|" +
      view.past.map(function (e) { return String(e.id); }).join(",") + "|" + view.updated + "|" +
      (view.upcoming[0] ? countdownLabel(clock, view.upcoming[0]) : "");
    if (!force && key === shownKey) return;
    shownKey = key;
    renderNext(nextBox, view, clock);
    renderUpcoming(list, emptyNote, view, clock);
    renderArchive(archive, view);
    if (pastCount) pastCount.textContent = view.past.length ? "· " + view.past.length + (view.past.length === 1 ? " stop" : " stops") : "";
    if (archiveHead) archiveHead.textContent = view.seasonYear ? "The " + view.seasonYear + " season" : "The season so far";
    if (archiveNote) archiveNote.textContent = view.past.length
      ? "Every public market and pop-up from this season, newest first. Venue and city only — check Instagram for the latest before you travel."
      : "No public stops are in the archive yet. They will appear here after each market.";
    if (updatedNote) updatedNote.textContent = view.updated ? "Season feed updated " + core.shortDate(view.updated) + ", " + view.updated.slice(0, 4) : "";
  }

  if (!root.fetch) {
    nextBox.textContent = ""; nextBox.setAttribute("aria-busy", "false");
    nextBox.appendChild(el("p", "nm__state", "Your browser can't load the live season feed. Email " + TO + " or check Instagram for dates."));
    renderUnavailable("Your browser can't load the live season feed.");
    return;
  }
  Promise.all([getJSON(SOURCES), getJSON(APPROVED).catch(function () { return { ids: [] }; })])
    .then(function (v) {
      loaded = { feed: v[0], approved: v[1] };
      paint(true);
      // Keep "Next stop" honest when a market ends while the page stays open.
      setInterval(function () { if (loaded && !document.hidden) paint(false); }, 30000);
      document.addEventListener("visibilitychange", function () { if (!document.hidden && loaded) paint(false); });
    })
    .catch(function () { feedError(); });
})(typeof window !== "undefined" ? window : globalThis);
