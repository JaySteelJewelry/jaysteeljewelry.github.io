/* JAY STEEL JEWELRY — home page: the market panel and the latest post.
   Market rules (approval gate, exclusions, venue + city only, validation) live once in /assets/events-core.js.
   Latest post: /data/latest_post.json, written by Tab's latest-post updater. No post -> follow on Instagram.
   All fetches are network-first (no-store); every node is built with textContent, never innerHTML. */
(function (root) {
  "use strict";
  var core = (typeof module !== "undefined" && module.exports) ? require("./events-core.js") : root.JSJEvents;
  // Served from this repo (npm run sync:events refreshes it); the other repo is only a fallback.
  var EVENTS = [
    "/data/events.json",
    "https://raw.githubusercontent.com/JaySteelJewelry/jaysteel-market-logistics-app/main/data/events.json",
    "https://jaysteeljewelry.github.io/jaysteel-market-logistics-app/data/events.json"
  ];
  var APPROVED = ["/data/approved_events.json", "https://raw.githubusercontent.com/JaySteelJewelry/jaysteeljewelry.github.io/main/data/approved_events.json"];
  var LATEST = ["/data/latest_post.json", "https://raw.githubusercontent.com/JaySteelJewelry/jaysteeljewelry.github.io/main/data/latest_post.json"];
  var DOC = typeof document !== "undefined" ? document : null;
  var IG = "https://www.instagram.com/jaysteeljewelry/";
  var igLink = DOC && DOC.querySelector('.sfoot__links a[href*="instagram.com"]');
  if (igLink) IG = igLink.href;
  var mailLink = DOC && DOC.querySelector('.sfoot__links a[href^="mailto:"]');
  var TO = (mailLink && mailLink.href.replace(/^mailto:/, "").split("?")[0]) || "jaysteeljewelry@gmail.com";
  var MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  var PF = { facebook: "Facebook", instagram: "Instagram", x: "X", tiktok: "TikTok" };

  /* A caption is typed by hand on Facebook or Instagram, so it can carry the venue's street address
     ("175 Fountains Way, St Johns FL"). One bad caption must not undo the rule that no street address
     ever appears on a page: the house number and street name are cut, the venue and town stay.
     A number must be followed by a name AND a street suffix, so "Sat Nov 14 · 11 AM–2 PM" and
     "18K gold plating" are never mistaken for an address. */
  var STREET = /\b\d{1,6}\s+(?:[A-Za-z0-9.'-]+\s+){1,4}?(?:st|street|ave|avenue|rd|road|blvd|boulevard|ln|lane|dr|drive|ct|court|pl|place|pkw?y|parkway|way|hwy|highway|ter|terrace|cir|circle|trl|trail|loop)\.?(?=[\s,;]|$)/gi;
  function stripStreet(line) {
    return String(line || "").replace(STREET, " ")
      .replace(/\s*,\s*(?=[,.;]|$)/g, "").replace(/\s*,\s*,/g, ",")
      .replace(/[ \t]{2,}/g, " ").replace(/\s+([,.;])/g, "$1").replace(/[ \t]+$/gm, "");
  }

  /* Captions: no street address, no off-site store line or "all our links" line, no bare URLs, no trailing hashtags. */
  function cleanCaption(c) {
    return String(c || "").split(/\r?\n/).filter(function (l) { return !/sq[u]are\.|sq[u]areup/i.test(l) && !/^\s*(shop online|all our links|shop \+ find us)\s*:/i.test(l); })
      .map(function (l) { return stripStreet(l).replace(/https?:\/\/\S+/g, "").replace(/\s+$/, ""); })
      .filter(function (l) { return /[a-z0-9]/i.test(l) || !l.trim(); }).join("\n")
      .replace(/(\s*#\w+)+\s*$/, "").replace(/\n{3,}/g, "\n\n").trim();
  }

  /* Calendar file for the "Add to calendar" button: the shared builder, so this card, /markets/ and the landing page
     and the Circuit app cannot drift (same venue + city only, same Eastern timezone block). */
  function buildICS(e) { return core.buildICS(e, "https://jaysteeljewelry.github.io/"); }
  function relDate(iso) {
    var t = Date.parse(iso); if (!t) return "";
    var days = Math.floor((Date.now() - t) / 864e5);
    if (days < 1) return "Today"; if (days < 2) return "Yesterday"; if (days < 7) return days + " days ago";
    var d = new Date(t); return MON[d.getMonth()] + " " + d.getDate() + (d.getFullYear() !== new Date().getFullYear() ? ", " + d.getFullYear() : "");
  }
  function countdownText(today, e) {
    var days = core.daysBetween(today, e.date);
    if (days <= 0) return "Today";
    if (days === 1) return "Tomorrow";
    return "In " + days + " days";
  }

  var api = {
    pickEvents: core.pickEvents, cleanCaption: cleanCaption, buildICS: buildICS,
    place: core.place, hours: core.hours, displayName: core.displayName
  };
  if (typeof module !== "undefined" && module.exports) { module.exports = api; return; }

  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function svg(d) {
    var ns = "http://www.w3.org/2000/svg", s = document.createElementNS(ns, "svg"), p = document.createElementNS(ns, "path");
    s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true"); p.setAttribute("d", d); s.appendChild(p); return s;
  }
  var CAL = "M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM12 12v5M9.5 14.5h5";
  var CAM = "M4 8h3l1.5-2h7L17 8h3v11H4zM12 10a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z";
  var ARROW = "M5 12h14M13 6l6 6-6 6";

  /* Search engines read the stop from this data block. It is built from the same event the card shows,
     so it cannot advertise a stop, a venue or an address the page withholds. */
  function addSchema(e) {
    var old = document.getElementById("jsj-event"); if (old) old.parentNode.removeChild(old);
    var s = document.createElement("script"); s.type = "application/ld+json"; s.id = "jsj-event";
    s.textContent = JSON.stringify(core.eventSchema(e)); document.head.appendChild(s);
  }
  function getJSON(urls, i) {
    i = i || 0; if (i >= urls.length) return Promise.reject(new Error("unavailable"));
    var u = urls[i] + (urls[i].indexOf("?") === -1 ? "?" : "&") + "t=" + Date.now();
    var ctl = root.AbortController ? new AbortController() : null, tm = setTimeout(function () { if (ctl) ctl.abort(); }, 8000);
    return fetch(u, { cache: "no-store", signal: ctl ? ctl.signal : undefined }).then(function (r) { clearTimeout(tm); if (!r.ok) throw new Error(r.status); return r.json(); })
      .catch(function () { clearTimeout(tm); return getJSON(urls, i + 1); });
  }

  function shortLabel(iso) {
    var d = new Date(iso + "T12:00:00Z");
    return MON[d.getUTCMonth()] + " " + d.getUTCDate();
  }

  function renderRecap(past) {
    var list = el("ol", "recap"); list.setAttribute("aria-label", "Recent public stops");
    past.slice(0, 3).forEach(function (e) {
      var li = el("li", "recap__item");
      li.appendChild(el("span", "recap__date", shortLabel(e.date)));
      var body = el("div");
      body.appendChild(el("p", "recap__name", core.displayName(e.name)));
      var pl = core.place(e);
      body.appendChild(el("p", "recap__meta", pl || core.hours(e)));
      li.appendChild(body); list.appendChild(li);
    });
    return list;
  }

  function renderOffseason(box, past) {
    box.textContent = ""; box.setAttribute("aria-busy", "false"); box.className = "offseason";
    box.appendChild(el("p", "eyebrow", "Season update"));
    var year = past.length ? past[0].date.slice(0, 4) : "";
    if (!past.length) {
      box.appendChild(el("h3", "offseason__title", "New dates are coming soon."));
      box.appendChild(el("p", "offseason__copy", "We're confirming the next markets and pop-ups now. Join the list and we'll tell you where we'll be next."));
      var only = el("div", "offseason__actions");
      var join = el("a", "btn btn--gold"); join.href = "#list"; join.textContent = "Get dates by email";
      only.appendChild(join); box.appendChild(only);
      return;
    }
    box.appendChild(el("h3", "offseason__title", "The " + year + " season has wrapped."));
    box.appendChild(el("p", "offseason__copy", past.length + " public stops are in the books, across Jacksonville and beyond. New dates are being confirmed now — join the list and we'll tell you where we'll be next."));
    var acts = el("div", "offseason__actions");
    var a = el("a", "btn btn--gold"); a.href = "#list"; a.textContent = "Get dates by email";
    var b = el("a", "btn btn--line"); b.href = "/markets/#archive"; b.textContent = "See the " + year + " season";
    acts.appendChild(a); acts.appendChild(b); box.appendChild(acts);
    box.appendChild(renderRecap(past));
  }

  /* A failed feed must not look like an off-season: say the season could not load and offer a way to ask. */
  function renderFeedError(box) {
    box.textContent = ""; box.setAttribute("aria-busy", "false"); box.className = "offseason";
    box.appendChild(el("p", "eyebrow", "Season update"));
    box.appendChild(el("h3", "offseason__title", "We couldn't load the season just now."));
    box.appendChild(el("p", "offseason__copy", "Check your connection and try again, or email " + TO + " and we'll send the latest dates."));
    var acts = el("div", "offseason__actions");
    var mail = el("a", "btn btn--gold"); mail.href = "mailto:" + TO; mail.textContent = "Email us for dates";
    var ig = el("a", "btn btn--line"); ig.href = IG; ig.target = "_blank"; ig.rel = "noopener noreferrer"; ig.textContent = "Check Instagram";
    acts.appendChild(mail); acts.appendChild(ig); box.appendChild(acts);
  }

  function renderMarket(box, list, past) {
    var e = list[0];
    if (!e) { renderOffseason(box, past || []); return; }
    box.textContent = ""; box.setAttribute("aria-busy", "false"); box.className = "card nm";
    var d = new Date(e.date + "T12:00:00Z"), today = core.nowET().date;
    var date = el("div", "nm__date"); date.setAttribute("aria-hidden", "true");
    date.appendChild(el("span", "nm__dow", DOW[d.getUTCDay()])); date.appendChild(el("span", "nm__day", String(d.getUTCDate()))); date.appendChild(el("span", "nm__mon", MON[d.getUTCMonth()]));
    var body = el("div", "nm__body"), top = el("div", "nm__top");
    if (e.date === today) top.appendChild(el("span", "nm__soon", "Today"));
    top.appendChild(el("span", "nm__count", countdownText(today, e) + " · " + core.dateRange(e)));
    body.appendChild(top);
    body.appendChild(el("h3", "nm__name", core.displayName(e.name)));
    var pl = core.place(e); if (pl) body.appendChild(el("p", "nm__meta", pl));
    body.appendChild(el("p", "nm__when", core.hours(e)));
    var bars = el("div", "nm__actions");
    var b = el("button", "btn btn--gold btn--sm nm__cal"); b.type = "button";
    b.appendChild(svg(CAL)); b.appendChild(el("span", null, "Add to calendar"));
    b.addEventListener("click", function () {
      var blob = new Blob([buildICS(e)], { type: "text/calendar" }), a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = "jay-steel-" + e.date + ".ics"; document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
    });
    var all = el("a", "btn btn--line btn--sm"); all.href = "/markets/"; all.textContent = "All market dates";
    bars.appendChild(b); bars.appendChild(all); body.appendChild(bars);
    box.appendChild(date); box.appendChild(body);
    addSchema(e);
  }

  function renderFollow(box) {
    box.textContent = ""; box.setAttribute("aria-busy", "false"); box.className = "card lp lp--empty";
    box.appendChild(el("p", "eyebrow", "On social"));
    box.appendChild(el("h3", null, "New posts every week."));
    box.appendChild(el("p", "lp__state", "Drops, market mornings and behind-the-table moments — first on Instagram."));
    var a = el("a", "btn btn--gold"); a.href = IG; a.target = "_blank"; a.rel = "noopener noreferrer";
    a.appendChild(svg(CAM)); a.appendChild(el("span", null, "Follow @JaySteelJewelry"));
    box.appendChild(a);
  }
  function renderPost(box, data) {
    var p = data && data.latest;
    if (!p || !p.permalink || !/^https:\/\/(www\.)?(facebook\.com|instagram\.com|x\.com|twitter\.com|tiktok\.com)\//.test(p.permalink)) { renderFollow(box); return; }
    box.textContent = ""; box.setAttribute("aria-busy", "false"); box.className = "card lp";
    var name = PF[p.platform] || "Social";
    var top = el("div", "lp__top"), pf = el("span", "lp__pf"), mk = document.createElement("img");
    mk.src = "/assets/mark-steel-96.png"; mk.alt = ""; mk.width = 22; mk.height = 21; pf.appendChild(mk);
    var who = el("div", "lp__who"); who.appendChild(el("b", null, "@JaySteelJewelry")); who.appendChild(el("span", null, name + " · " + relDate(p.date)));
    top.appendChild(pf); top.appendChild(who); box.appendChild(top);
    if (p.image && /^\/assets\/latest\//.test(p.image)) {
      var fig = el("a", "lp__img"); fig.href = p.permalink; fig.target = "_blank"; fig.rel = "noopener noreferrer"; fig.setAttribute("aria-label", "Open the post on " + name);
      var im = document.createElement("img"); im.src = p.image; im.alt = "Latest JAY STEEL JEWELRY post"; im.loading = "lazy"; im.decoding = "async";
      if (p.image_w && p.image_h) { im.width = p.image_w; im.height = p.image_h; fig.style.aspectRatio = p.image_w + "/" + p.image_h; }
      im.onerror = function () { fig.remove(); };
      fig.appendChild(im); box.appendChild(fig);
    }
    var cap = cleanCaption(p.caption); if (cap) box.appendChild(el("p", "lp__cap", cap));
    var act = el("div", "lp__act"), a = el("a", "btn btn--line"); a.href = p.permalink; a.target = "_blank"; a.rel = "noopener noreferrer";
    a.appendChild(el("span", null, "View on " + name)); a.appendChild(svg(ARROW)); act.appendChild(a); box.appendChild(act);
  }

  var yr = document.getElementById("yr"); if (yr) yr.textContent = String(new Date().getFullYear());
  var nm = document.getElementById("nm"), lp = document.getElementById("lp");
  if (!root.fetch) { if (nm) renderFeedError(nm); if (lp) renderFollow(lp); return; }
  if (nm) Promise.all([getJSON(EVENTS), getJSON(APPROVED).catch(function () { return []; })])
    .then(function (v) {
      // Both helpers receive validated events; pickEvents keeps the days ahead, pickPast the season behind.
      var usable = core.usableEvents(v[0]);
      var next = core.pickEvents(usable, null, v[1]);
      var past = core.pickPast(usable, null, v[1], 0);
      renderMarket(nm, next, past);
    }).catch(function () { renderFeedError(nm); });
  if (lp) getJSON(LATEST).then(function (d) { renderPost(lp, d); }).catch(function () { renderFollow(lp); });
})(typeof window !== "undefined" ? window : globalThis);
