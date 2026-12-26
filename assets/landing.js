/* JAY STEEL JEWELRY — "Find us at" calendar for the landing page at /.
   The market rules (approval gate, no Hyatt Place, no Park Street, venue + city only) live once in
   /assets/events-core.js, shared with /markets/ and the Circuit; this file adds the calendar layout,
   the .ics download and the Google Calendar link. Built with DOM nodes + textContent only (data is never
   parsed as markup). */
(function (root) {
  "use strict";
  var core = (typeof module !== "undefined" && module.exports) ? require("../assets/events-core.js") : root.JSJEvents;
  // Served from this repo (npm run sync:events refreshes it); the other repo is only a fallback.
  var SOURCES = [
    "/data/events.json",
    "https://raw.githubusercontent.com/JaySteelJewelry/jaysteel-market-logistics-app/main/data/events.json",
    "https://jaysteeljewelry.github.io/jaysteel-market-logistics-app/data/events.json"
  ];
  var APPROVED = [
    "/data/approved_events.json",
    "https://raw.githubusercontent.com/JaySteelJewelry/jaysteeljewelry.github.io/main/data/approved_events.json"
  ];
  var PAGE = "https://jaysteeljewelry.github.io/";
  var MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  var DOW = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
  var DOC = typeof document !== "undefined" ? document : null;
  /* The landing page shows a Markets button only while /markets/ is published; the off-season links follow it. */
  var hasMarkets = !!(DOC && DOC.querySelector(".links a[href='/markets/']"));
  var mailLink = DOC && DOC.querySelector('.foot__mail');
  var TO = (mailLink && mailLink.href.replace(/^mailto:/, "").split("?")[0]) || "jaysteeljewelry@gmail.com";

  /* Calendar files and Google Calendar links come from /assets/events-core.js — one implementation,
     shared with the Circuit app. */
  function buildICS(e) { return core.buildICS(e, PAGE); }
  function googleURL(e) { return core.googleURL(e, PAGE); }

  /* ---------- DOM ---------- */
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function svgIcon(d) {
    var ns = "http://www.w3.org/2000/svg", s = document.createElementNS(ns, "svg"), p = document.createElementNS(ns, "path");
    s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true"); p.setAttribute("d", d); s.appendChild(p); return s;
  }
  var CAL_ICON = "M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM12 12v5M9.5 14.5h5";

  /* The stop this page shows, in the language a search crawler reads. Built from the same event the card
     renders, so the markup can never contradict the page or leak a street address. */
  function addSchema(e) {
    var old = document.getElementById("jsj-event"); if (old) old.parentNode.removeChild(old);
    var s = document.createElement("script"); s.type = "application/ld+json"; s.id = "jsj-event";
    s.textContent = JSON.stringify(core.eventSchema(e, "https://jaysteeljewelry.github.io/")); document.head.appendChild(s);
  }

  function card(e) {
    var li = el("li", "ev ev--next");
    var d = new Date(e.date + "T12:00:00Z");
    var tile = el("div", "ev__date"); tile.setAttribute("aria-hidden", "true");
    tile.appendChild(el("span", "ev__dow", DOW[d.getUTCDay()]));
    tile.appendChild(el("span", "ev__day", String(d.getUTCDate())));
    tile.appendChild(el("span", "ev__mon", MONTHS[d.getUTCMonth()].slice(0, 3)));
    var body = el("div", "ev__body");
    body.appendChild(el("span", "ev__badge", "Next up"));
    var name = core.displayName(e.name);
    body.appendChild(el("h3", "ev__name", name));
    // "Sun, Dec 13" or, for a multi-day stop, "Sun, Dec 13 – Tue, Dec 15" from the shared module.
    var when = core.dateRange(e);
    if (when !== core.shortDate(e.date)) body.appendChild(el("p", "ev__meta", when));
    var sr = el("span", "visually-hidden"); sr.textContent = when + ". ";
    var meta = el("p", "ev__meta", core.hours(e)); meta.insertBefore(sr, meta.firstChild);
    body.appendChild(meta);
    var pl = core.place(e); if (pl) body.appendChild(el("p", "ev__meta", pl));
    var acts = el("div", "ev__actions");
    var a = el("a", "chip"); a.href = "data:text/calendar;charset=utf-8," + encodeURIComponent(buildICS(e));
    a.setAttribute("download", "jay-steel-" + (e.id || core.compact(e.date)) + ".ics");
    a.setAttribute("aria-label", "Add " + name + " on " + when + " to your calendar");
    a.appendChild(svgIcon(CAL_ICON)); a.appendChild(document.createTextNode("Add to calendar"));
    var g = el("a", "chip", "Google"); g.href = googleURL(e); g.target = "_blank"; g.rel = "noopener noreferrer";
    g.setAttribute("aria-label", "Add " + name + " to Google Calendar (opens in a new tab)");
    acts.appendChild(a); acts.appendChild(g);
    li.appendChild(tile); li.appendChild(body); li.appendChild(acts);
    return li;
  }

  function render(box, events, past) {
    box.textContent = ""; box.setAttribute("aria-busy", "false");
    if (!events.length) { empty(box, past || []); return; }
    // One date at a time — the next one; it rolls to the following event when it ends.
    var e = events[0], d = new Date(e.date + "T12:00:00Z");
    box.appendChild(el("h3", "month", MONTHS[d.getUTCMonth()] + " " + d.getUTCFullYear()));
    var ul = el("ul", "events"); ul.setAttribute("role", "list");
    ul.appendChild(card(e)); box.appendChild(ul);
    addSchema(e);
    var note = el("p", "cal__note"); note.appendChild(document.createTextNode("Times are Eastern. Plans can change: "));
    var ig = el("a", null, "Instagram"); ig.href = "https://www.instagram.com/jaysteeljewelry/"; ig.target = "_blank"; ig.rel = "noopener noreferrer";
    note.appendChild(ig); note.appendChild(document.createTextNode(" always has the latest."));
    box.appendChild(note);
  }
  /* Off-season is an honest state, not an error: say the season wrapped, how many public stops are in
     the books, and send visitors to the archive and the email list for new dates. */
  function empty(box, past) {
    box.textContent = ""; box.setAttribute("aria-busy", "false");
    var wrap = el("div", "cal__state cal__off");
    wrap.appendChild(el("p", "cal__off-kicker", "Season update"));
    if (past.length) {
      var year = String(past[0].date || "").slice(0, 4);
      wrap.appendChild(el("strong", "cal__off-title", year ? "The " + year + " season has wrapped." : "New dates coming soon."));
      wrap.appendChild(el("p", "cal__off-copy", past.length + " public " + (past.length === 1 ? "stop is" : "stops are") + " in the books. New dates are being confirmed now — follow along and we'll announce them here first."));
    } else {
      wrap.appendChild(el("strong", "cal__off-title", "New dates coming soon."));
      wrap.appendChild(el("p", "cal__off-copy", "Follow along and we'll announce new stops here first."));
    }
    var acts = el("div", "cal__off-actions");
    var ig = el("a", "btn btn--gold", "Follow on Instagram"); ig.href = "https://www.instagram.com/jaysteeljewelry/"; ig.target = "_blank"; ig.rel = "noopener noreferrer";
    acts.appendChild(ig);
    if (hasMarkets) {
      var more = el("a", "btn btn--line", "Markets & archive"); more.href = "/markets/";
      acts.appendChild(more);
    }
    wrap.appendChild(acts);
    box.appendChild(wrap);
  }
  /* A failed feed is not the off-season: say the calendar could not load instead of claiming no dates exist. */
  function failed(box) {
    box.textContent = ""; box.setAttribute("aria-busy", "false");
    var wrap = el("div", "cal__state cal__off");
    wrap.appendChild(el("p", "cal__off-kicker", "Season update"));
    wrap.appendChild(el("strong", "cal__off-title", "We couldn't load the season just now."));
    wrap.appendChild(el("p", "cal__off-copy", "Check your connection and try again, or email " + TO + " for the latest dates."));
    var acts = el("div", "cal__off-actions");
    var ig = el("a", "btn btn--gold", "Check Instagram"); ig.href = "https://www.instagram.com/jaysteeljewelry/"; ig.target = "_blank"; ig.rel = "noopener noreferrer";
    var mail = el("a", "btn btn--line", "Email us for dates"); mail.href = "mailto:" + TO;
    acts.appendChild(ig); acts.appendChild(mail);
    wrap.appendChild(acts);
    box.appendChild(wrap);
  }
  function load(urls, i) {
    i = i || 0;
    if (i >= urls.length) return Promise.reject(new Error("no source"));
    var ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
    var t = setTimeout(function () { if (ctl) ctl.abort(); }, 9000);
    return fetch(urls[i], { cache: "no-cache", signal: ctl ? ctl.signal : undefined })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (data) { clearTimeout(t); return data; },
        function () { clearTimeout(t); return load(urls, i + 1); });
  }

  var api = {
    pickEvents: core.pickEvents, pickPast: core.pickPast, buildICS: buildICS, googleURL: googleURL,
    place: core.place, displayName: core.displayName, hours: core.hours, SHOW_STATUSES: core.SHOW_STATUSES
  };
  if (typeof module !== "undefined" && module.exports) { module.exports = api; return; }

  /* ---------- boot ---------- */
  var yr = document.getElementById("yr"); if (yr) yr.textContent = String(new Date().getFullYear());
  var box = document.getElementById("cal");
  if (!box) return;
  if (!root.fetch) { failed(box); return; }
  Promise.all([
    load(SOURCES, 0),
    load(APPROVED, 0).catch(function () { return { ids: [] }; })
  ]).then(function (v) {
    render(box, core.pickEvents(core.usableEvents(v[0]), null, v[1]), core.pickPast(core.usableEvents(v[0]), null, v[1], 0));
  }).catch(function () { failed(box); });
})(typeof window !== "undefined" ? window : globalThis);
