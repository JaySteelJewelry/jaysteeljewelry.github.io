/* JAY STEEL Studio — /admin/ content editor. Zero dependencies, no innerHTML: every node is built
   with textContent / DOM APIs. Drafts stay in this tab until "Publish changes" commits them. */
(function () {
  "use strict";

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var S = { session: null, data: null, clean: "", tab: "pages", page: "home", busy: false };
  var uid = 0;

  /* ---------- tiny DOM builder ---------- */
  function add(n, kid) {
    if (kid == null || kid === false) return;
    if (Array.isArray(kid)) { kid.forEach(function (k) { add(n, k); }); return; }
    n.appendChild(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  function h(tag, props) {
    var n = document.createElement(tag);
    if (props) for (var k in props) {
      var v = props[k];
      if (v == null || v === false) continue;
      if (k === "class") n.className = v;
      else if (k === "text") n.textContent = v;
      else if (k.slice(0, 2) === "on") n.addEventListener(k.slice(2), v);
      else if (k === "value") n.value = v;
      else if (k === "checked") n.checked = !!v;
      else if (k === "hidden") n.hidden = !!v;
      else if (k === "disabled") n.disabled = !!v;
      else n.setAttribute(k, v === true ? "" : String(v));
    }
    for (var i = 2; i < arguments.length; i++) add(n, arguments[i]);
    return n;
  }
  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); }

  /* ---------- API ---------- */
  function api(path, opts) {
    opts = opts || {};
    var headers = { "x-jsj-admin": "1" };
    if (opts.body) headers["content-type"] = "application/json";
    return fetch(path, {
      method: opts.method || "GET",
      headers: headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      credentials: "same-origin",
      cache: "no-store"
    }).then(function (res) {
      return res.text().then(function (text) {
        var data = {};
        try { data = text ? JSON.parse(text) : {}; } catch (e) { data = {}; }
        if (!res.ok) {
          var err = new Error(data.error || ("http_" + res.status));
          err.status = res.status;
          err.data = data;
          throw err;
        }
        return data;
      });
    });
  }

  /* ---------- feedback ---------- */
  var toastTimer = null;
  function toast(msg, kind) {
    var t = $("#toast");
    clear(t);
    t.textContent = msg;
    t.className = "st-toast" + (kind === "bad" ? " st-toast--bad" : kind === "good" ? " st-toast--good" : "");
    t.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, kind === "bad" ? 6500 : 4200);
  }
  function doc() {
    return { content: S.data.content, collection: S.data.collection, events: S.data.events, approved: S.data.approved, latest: S.data.latest };
  }
  function isDirty() { return !!(S.data && JSON.stringify(doc()) !== S.clean); }
  function markDirty() {
    var btn = $("#publish-btn");
    var pill = $("#mode-pill");
    var dirty = isDirty();
    btn.disabled = !dirty || S.busy;
    btn.textContent = S.busy ? "Publishing…" : "Publish changes";
    pill.classList.toggle("st-pill--dirty", dirty);
    if (S.data) pill.textContent = (S.modeLabel ? S.modeLabel + " · " : "") + (dirty ? "Unsaved changes" : "Saved on server");
  }

  /* ---------- generic field builders ---------- */
  function labelFor(k) {
    var map = {
      meta: "Search & social", title: "Title", description: "Description", eyebrow: "Small label above", lede: "Intro text",
      ctaPrimary: "Primary button", ctaSecondary: "Secondary button", ctaCollection: "Collection button", ctaMarkets: "Markets button",
      ctaAsk: "Ask button", ctaInstagram: "Instagram button", cta: "Button text", ctaLabel: "Button", collectionLabel: "Collection button",
      collectionSub: "Collection subtitle", instagramLabel: "Instagram button", instagramSub: "Instagram subtitle", marketsLabel: "Markets button",
      marketsSub: "Markets subtitle", signupEyebrow: "Signup label", signupTitle: "Signup heading", signupLede: "Signup text",
      signupButton: "Signup button", directLabel: "Email label", updated: "Last updated line", p1: "Paragraph 1", p2: "Paragraph 2",
      p3: "Paragraph 3", p4: "Paragraph 4", sealLineA: "Seal line 1", sealLineB: "Seal line 2", body1: "Paragraph 1", body2: "Paragraph 2",
      card: "Card", hero: "Hero", collection: "Collection section", standard: "Our standard", markets: "Markets section", latest: "Latest post & signup",
      faq: "FAQ", contact: "Contact section", closing: "Closing call to action", next: "Next up", upcoming: "Dates ahead", archive: "Archive",
      notify: "Email signup", visit: "Plan your visit", brand: "Brand block", follow: "Follow along", calendar: "Find us at", share: "Share",
      aside: "The short version", collect: "What we collect", use: "How we use it", unsubscribe: "Unsubscribe or delete", cookies: "Cookies and tracking",
      accessibility: "Accessibility", changes: "Changes to this page", material: "Material line", footerBlurb: "Footer blurb",
      footerEditorial: "Footer small print", signupNote: "Signup privacy note", email: "Contact email", title: "Title"
    };
    if (map[k]) return map[k];
    return k.replace(/([A-Z])/g, " $1").replace(/^./, function (c) { return c.toUpperCase(); }).trim().replace(/^P ([1-4])$/, "Paragraph $1");
  }
  function isLongField(k, v) { return typeof v === "string" && (v.length > 72 || /^(lede|body|text|note|notice|care|summary|description|signupLede|signupNote|signupTitle|signupButton|lede|p[1-4]|a)$/i.test(k) || /(Lede|Body|Text|Note|Notice)$/.test(k)); }

  function field(obj, key, text, opts) {
    opts = opts || {};
    var id = "f" + (++uid);
    var val = obj[key] == null ? "" : String(obj[key]);
    var input;
    if (opts.area) {
      input = h("textarea", { id: id, rows: opts.rows || 4, spellcheck: "true" });
      input.value = val;
    } else {
      input = h("input", { id: id, type: opts.type || "text", autocomplete: "off", spellcheck: "true" });
      input.value = val;
    }
    if (opts.placeholder) input.setAttribute("placeholder", opts.placeholder);
    input.addEventListener("input", function () {
      if (opts.number) {
        var n = parseInt(input.value, 10);
        if (input.value === "" || !isFinite(n)) delete obj[key]; else obj[key] = n;
      } else obj[key] = input.value;
      markDirty();
    });
    var kids = [h("span", { text: text || labelFor(key) }), input];
    if (opts.hint) kids.push(h("p", { class: "st-field__hint", text: opts.hint }));
    return h("label", { class: "st-field" + (opts.wide ? " st-field--wide" : ""), for: id }, kids);
  }

  function selectField(obj, key, text, options, opts) {
    opts = opts || {};
    var id = "f" + (++uid);
    var sel = h("select", { id: id });
    options.forEach(function (o) {
      var opt = h("option", { value: o[0], text: o[1] });
      if (String(obj[key]) === String(o[0])) opt.selected = true;
      sel.appendChild(opt);
    });
    sel.addEventListener("change", function () {
      obj[key] = opts.number ? Number(sel.value) : sel.value;
      markDirty();
      if (opts.onchange) opts.onchange(sel.value);
    });
    return h("label", { class: "st-field" + (opts.wide ? " st-field--wide" : "") + (opts.cls ? " " + opts.cls : ""), for: id }, [h("span", { text: text }), sel]);
  }

  function checkField(obj, key, text, opts) {
    opts = opts || {};
    var input = h("input", { type: "checkbox", checked: obj[key] === true });
    input.addEventListener("change", function () {
      obj[key] = input.checked;
      markDirty();
      if (opts.onchange) opts.onchange(input.checked);
    });
    return h("label", { class: "st-check" }, [input, h("span", { text: text })]);
  }

  /* ---------- login / session ---------- */
  function showOnly(id) {
    ["login-view", "app-view", "offline-view"].forEach(function (x) { $("#" + x).hidden = x !== id; });
  }
  function showLogin(s) {
    showOnly("login-view");
    var configured = !!(s && s.configured);
    var form = $("#login-form");
    var msg = $("#login-msg");
    msg.className = "st-msg";
    Array.prototype.forEach.call(form.querySelectorAll("input,button"), function (el) { el.disabled = !configured; });
    if (!configured) {
      msg.textContent = "Studio is not configured yet. Set ADMIN_PASSWORD_HASH and ADMIN_SESSION_SECRET on this server (see README → Studio), then reload.";
    } else if (s && s.storageReady === false) {
      msg.textContent = "Login works, but publishing is not configured: set GITHUB_CONTENT_TOKEN (or run npm start locally).";
    } else {
      $("#login-note").textContent = "Every page, the collection, the market season and the latest post — edited here and published to the live site.";
    }
  }
  function enterApp(s) {
    showOnly("app-view");
    ["#logout-btn", "#reload-btn", "#publish-btn", "#mode-pill"].forEach(function (sel) { $(sel).hidden = false; });
    S.modeLabel = s.label || s.mode || "";
    var pill = $("#mode-pill");
    pill.textContent = S.modeLabel;
    loadState();
  }
  function loadState() {
    return api("/api/admin/state").then(function (res) {
      S.data = { content: res.content, collection: res.collection, events: res.events, approved: res.approved, latest: res.latest };
      S.clean = JSON.stringify(doc());
      S.modeLabel = res.label || res.mode || S.modeLabel;
      renderTabs();
      render();
      markDirty();
    }).catch(function (e) {
      if (e.status === 401) { S.session = { configured: true }; showLogin(S.session); return; }
      if (e.status === 503) { toast("Studio storage is not configured on this server (admin_storage_not_configured).", "bad"); }
      else toast("Could not load the site content (" + (e.message || "error") + ").", "bad");
    });
  }

  /* ---------- tabs ---------- */
  var TABS = [
    ["pages", "Pages"], ["collection", "Collection"], ["events", "Market season"], ["latest", "Latest post"], ["site", "Site & socials"]
  ];
  var NOTES = {
    pages: "Edit any page of the site. Visibility: Published puts the page on the live site; untick it to unpublish the page (its address returns 404 and every link to it is hidden). Show in menu controls the hamburger menu, top bar and footer. Home and the 404 page must stay published. Text fields accept **bold**, *italic* and [link text](/path). Nothing changes on the live site until you press Publish changes.",
    collection: "Each piece becomes a card on /collection/ in this order. Posters are JPG and reels are MP4, up to 2.5 MB each. No prices ever appear — the shop stays offline.",
    events: "A stop is public only when its status is booked, approved, confirmed or accepted AND it is paid — or when you tick Approved below. Venue and city only: never a street address.",
    latest: "The newest social post is saved here for later. The landing page at / shows the link tiles, not a post card, so nothing here is on the public site right now.",
    site: "Shared across the site: contact email, footer lines, calendar wording and social links. The landing tick puts a network's icon tile on the home page at /."
  };
  function renderTabs() {
    var nav = $("#tabs");
    clear(nav);
    TABS.forEach(function (t) {
      nav.appendChild(h("button", {
        class: "st-tab", type: "button", role: "tab", "aria-selected": S.tab === t[0] ? "true" : "false", text: t[1],
        onclick: function () { S.tab = t[0]; renderTabs(); render(); }
      }));
    });
  }
  function render() {
    if (!S.data) return;
    $("#tab-note").textContent = NOTES[S.tab] || "";
    var panel = $("#panel");
    clear(panel);
    if (S.tab === "pages") renderPages(panel);
    else if (S.tab === "collection") renderCollection(panel);
    else if (S.tab === "events") renderEvents(panel);
    else if (S.tab === "latest") renderLatest(panel);
    else if (S.tab === "site") renderSite(panel);
  }
  function showErrors(errors) {
    var old = $("#err-box");
    if (old) old.remove();
    if (!errors || !errors.length) return;
    var box = h("div", { class: "st-note", id: "err-box", role: "alert" },
      h("b", { text: "Fix these before publishing:" }),
      h("ul", null, errors.slice(0, 30).map(function (e) { return h("li", { text: e }); }))
    );
    $("#panel").insertBefore(box, $("#panel").firstChild);
    box.scrollIntoView({ block: "center" });
  }

  /* ---------- Pages tab ---------- */
  var PAGE_NAMES = { home: "Home (landing page)", collection: "The Collection", markets: "Markets", circuit: "The Circuit (stand-alone app)", privacy: "Privacy & accessibility", shop: "Shop (coming soon)", notfound: "404 page" };
  var MENUABLE_PAGES = ["collection", "markets", "circuit"];
  var LOCKED_PUBLISHED = ["home", "notfound"];
  function visibilitySet(page, pageKey) {
    var set = h("fieldset", { class: "st-set" }, h("legend", { text: "Visibility" }));
    var locked = LOCKED_PUBLISHED.indexOf(pageKey) >= 0;
    var canMenu = MENUABLE_PAGES.indexOf(pageKey) >= 0;
    var pub = h("input", { type: "checkbox", disabled: locked });
    var men = h("input", { type: "checkbox" });
    var pubHint = h("p", { class: "st-field__hint" });
    var menHint = h("p", { class: "st-field__hint" });
    function sync() {
      pub.checked = page.published !== false;
      men.checked = canMenu && page.published !== false && page.menu === true;
      men.disabled = !canMenu || page.published === false;
      pubHint.textContent = locked
        ? (pageKey === "home" ? "The landing page at / must stay published." : "The 404 page must stay published.")
        : page.published === false
          ? "Unpublished: the public page file is deleted, its address returns 404 and every link to it is hidden. The page is saved here and can be published again at any time."
          : "Published: the page is live at its address.";
      menHint.textContent = !canMenu
        ? "Only Collection, Markets and The Circuit can appear in the menu."
        : page.published === false
          ? "Publish the page first to show it in the menu."
          : "Shows the page in the hamburger menu, top bar and footer links.";
    }
    pub.addEventListener("change", function () {
      if (locked) { pub.checked = true; return; }
      page.published = pub.checked;
      if (!page.published && "menu" in page) page.menu = false;
      markDirty(); sync();
    });
    men.addEventListener("change", function () {
      if (!canMenu) { men.checked = false; return; }
      page.menu = men.checked;
      markDirty(); sync();
    });
    sync();
    set.appendChild(h("label", { class: "st-check" }, [pub, h("span", { text: "Published — visible to customers" })]));
    set.appendChild(pubHint);
    set.appendChild(h("label", { class: "st-check" }, [men, h("span", { text: "Show in menu" })]));
    set.appendChild(menHint);
    return set;
  }
  function renderPages(panel) {
    var pages = S.data.content.pages;
    var keys = Object.keys(pages);
    if (keys.indexOf(S.page) < 0) S.page = keys[0];
    var picker = selectField(S, "page", "Page", keys.map(function (k) { return [k, PAGE_NAMES[k] || k]; }), {
      cls: "st-page-picker", onchange: function () { render(); }
    });
    panel.appendChild(h("div", { class: "st-set" }, picker));

    var page = pages[S.page];
    panel.appendChild(visibilitySet(page, S.page));
    Object.keys(page).forEach(function (key) {
      if (key === "published" || key === "menu") return;
      var val = page[key];
      if (key === "meta") return panel.appendChild(metaSet(page, key, val));
      if (Array.isArray(val)) {
        if (key === "perks") return panel.appendChild(perksSet(page, key));
        return;
      }
      if (val && typeof val === "object") return panel.appendChild(groupSet(page, key, val));
    });
  }
  function metaSet(page, key, meta) {
    var set = h("fieldset", { class: "st-set" }, h("legend", { text: "Search & social" }));
    var grid = h("div", { class: "st-grid" });
    grid.appendChild(field(meta, "title", "Browser / search title", { wide: true, hint: "Keep it under 60-70 characters so it is not cut off in search results." }));
    if ("description" in meta) grid.appendChild(field(meta, "description", "Search / social description", { area: true, wide: true, rows: 3, hint: "Aim for 150-160 characters." }));
    set.appendChild(grid);
    return set;
  }
  function groupSet(page, key, obj) {
    var set = h("fieldset", { class: "st-set" }, h("legend", { text: labelFor(key) }));
    var grid = h("div", { class: "st-grid" });
    Object.keys(obj).forEach(function (k) {
      if (typeof obj[k] !== "string") return;
      grid.appendChild(field(obj, k, labelFor(k), { area: isLongField(k, obj[k]), wide: isLongField(k, obj[k]), rows: Math.min(8, Math.max(3, Math.ceil(obj[k].length / 90))) }));
    });
    set.appendChild(grid);
    return set;
  }
  function perksSet(page, key) {
    var set = h("fieldset", { class: "st-set" }, h("legend", { text: "Perks under the logo" }));
    page[key].forEach(function (p, i) {
      var input = h("input", { type: "text", class: "st-input", value: p, "aria-label": "Perk " + (i + 1) });
      input.addEventListener("input", function () { page[key][i] = input.value; markDirty(); });
      set.appendChild(h("div", { class: "st-row" }, input,
        h("button", { class: "st-btn st-btn--sm st-btn--danger", type: "button", text: "Remove", onclick: function () { page[key].splice(i, 1); markDirty(); render(); } })
      ));
    });
    set.appendChild(h("p", null, h("button", { class: "st-btn st-btn--sm", type: "button", text: "Add perk", onclick: function () { page[key].push("New perk"); markDirty(); render(); } })));
    return set;
  }

  /* ---------- Collection tab ---------- */
  var CATS = [["necklaces", "Necklaces"], ["earrings", "Earrings"], ["bracelets", "Bracelets"], ["sets", "Gift sets"]];
  var CAT_ONE = { necklaces: "Necklace", earrings: "Earrings", bracelets: "Bracelets", sets: "Gift set" };
  var CARE_DEFAULT = "wipe with a soft, dry cloth. Keep away from perfume, lotion and pool water, and store dry.";
  function move(arr, i, dir) {
    var j = i + dir;
    if (j < 0 || j >= arr.length) return;
    var tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
  }
  function readBase64(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { var s = String(r.result); resolve(s.slice(s.indexOf(",") + 1)); };
      r.onerror = function () { reject(new Error("read_failed")); };
      r.readAsDataURL(file);
    });
  }
  function uploadError(e) {
    if (e.status === 413 || e.message === "file_too_large") return "That file is larger than 2.5 MB. Compress it and try again.";
    if (e.message === "unsupported_file") return "That file type did not match the field (JPG for posters, MP4 for reels, JPG/PNG/WebP for the post image).";
    if (e.message === "invalid_slug") return "Give the piece a valid id before uploading.";
    return "Upload failed (" + (e.message || "error") + "). Nothing was changed.";
  }
  function uploadFile(kind, slug, file, onDone) {
    if (!file) return;
    if (file.size > 2500000) { toast("That file is larger than 2.5 MB. Compress it and try again.", "bad"); return; }
    toast("Uploading " + file.name + "…");
    readBase64(file).then(function (data) {
      return api("/api/admin/upload", { method: "POST", body: { kind: kind, slug: slug, data: data } });
    }).then(function (res) {
      toast("Uploaded " + res.path + " — now press Publish changes to put it on the site.", "good");
      onDone(res);
    }).catch(function (e) { toast(uploadError(e), "bad"); });
  }
  function uploadButton(label, accept, kind, slug, onDone) {
    var input = h("input", { type: "file", accept: accept, hidden: true });
    input.addEventListener("change", function () {
      var file = input.files && input.files[0];
      input.value = "";
      if (file) uploadFile(kind, slug, file, onDone);
    });
    return h("span", { class: "st-row" },
      h("button", { class: "st-btn st-btn--sm", type: "button", text: label, onclick: function () { input.click(); } }),
      input
    );
  }
  function renderCollection(panel) {
    var col = S.data.collection;
    panel.appendChild(h("div", { class: "st-set st-set__head" },
      h("div", null, h("h2", { text: "Pieces (" + col.pieces.length + ")" }), h("p", { class: "st-muted", text: "Order here is the order on /collection/." })),
      h("button", {
        class: "st-btn st-btn--gold st-btn--sm", type: "button", text: "Add piece", onclick: function () {
          var id = "piece-" + Date.now().toString(36);
          col.pieces.push({
            id: id, name: "New piece", category: "necklaces", categoryLabel: "Necklace", material: "", summary: "",
            details: ["Detail"], care: CARE_DEFAULT, video: "/media/reels/web/" + id + ".mp4", poster: "/media/reels/web/" + id + ".jpg",
            alt: "", featured: false
          });
          markDirty();
          render();
        }
      })
    ));
    col.pieces.forEach(function (p, i) { panel.appendChild(pieceCard(p, i)); });
  }
  function pieceCard(p, i) {
    var pieces = S.data.collection.pieces;
    var card = h("article", { class: "st-card" });
    var title = h("span", { class: "st-card__title" }, h("span", { text: "Piece " + (i + 1) + " · " + (p.name || "Untitled") }));
    card.appendChild(h("div", { class: "st-card__head" },
      title,
      h("div", { class: "st-row" },
        h("button", { class: "st-btn st-btn--sm", type: "button", text: "↑ Up", disabled: i === 0, "aria-label": "Move piece up", onclick: function () { move(pieces, i, -1); markDirty(); render(); } }),
        h("button", { class: "st-btn st-btn--sm", type: "button", text: "↓ Down", disabled: i === pieces.length - 1, "aria-label": "Move piece down", onclick: function () { move(pieces, i, 1); markDirty(); render(); } }),
        h("button", { class: "st-btn st-btn--sm st-btn--danger", type: "button", text: "Delete", onclick: function () { if (confirm("Remove " + (p.name || "this piece") + " from the lookbook? Media files stay in the repo.")) { pieces.splice(i, 1); markDirty(); render(); } } })
      )
    ));

    var img = h("img", { class: "st-media__shot", alt: "", src: p.poster || "" });
    var paths = h("p", { class: "st-field__hint", text: "Poster: " + p.poster + "  ·  Reel: " + p.video });
    img.addEventListener("error", function () { img.hidden = true; });
    img.addEventListener("load", function () { img.hidden = false; });
    var ctrl = h("div", { class: "st-media__ctrl" },
      h("div", { class: "st-row" },
        uploadButton("Upload poster (JPG)", "image/jpeg,.jpg", "piece-poster", p.id, function (res) {
          p.poster = res.path; img.src = res.path; img.hidden = false; paths.textContent = "Poster: " + p.poster + "  ·  Reel: " + p.video; markDirty();
        }),
        uploadButton("Upload reel (MP4)", "video/mp4,.mp4", "piece-reel", p.id, function (res) {
          p.video = res.path; paths.textContent = "Poster: " + p.poster + "  ·  Reel: " + p.video; markDirty();
        })
      ),
      h("p", { class: "st-field__hint", text: "Max 2.5 MB each. Upload first, then Publish changes. The poster is the still shown before the reel plays." }),
      paths
    );
    card.appendChild(h("div", { class: "st-media" }, img, ctrl));

    var g = h("div", { class: "st-grid" });
    var idField = field(p, "id", "Piece id (URL anchor + media file names)", {
      wide: true, hint: "Lowercase letters, numbers and hyphens. Changing it renames the poster/reel paths, so upload media again after a rename."
    });
    var idInput = idField.querySelector("input");
    idInput.addEventListener("input", function () {
      p.video = "/media/reels/web/" + p.id + ".mp4";
      p.poster = "/media/reels/web/" + p.id + ".jpg";
      paths.textContent = "Poster: " + p.poster + "  ·  Reel: " + p.video;
    });
    g.appendChild(idField);
    g.appendChild(field(p, "name", "Name"));
    g.appendChild(selectField(p, "category", "Category", CATS, {
      onchange: function (v) { p.categoryLabel = CAT_ONE[v] || p.categoryLabel; markDirty(); render(); }
    }));
    g.appendChild(field(p, "categoryLabel", "Category label (on the card)"));
    g.appendChild(field(p, "material", "Material"));
    g.appendChild(field(p, "alt", "Image / video description (alt text)", { hint: "Describe what is shown for visitors who cannot see the reel." }));
    g.appendChild(field(p, "summary", "Card description", { area: true, wide: true, rows: 2 }));
    g.appendChild(field(p, "care", "Care note", { area: true, wide: true, rows: 2, placeholder: CARE_DEFAULT }));
    card.appendChild(g);
    card.appendChild(h("div", { class: "st-row" }, checkField(p, "featured", "Featured on the home page rail")));

    var sub = h("div", { class: "st-sub" });
    sub.appendChild(h("div", { class: "st-sub__head" }, h("span", { text: "Details list (shown under Details & care)" }),
      h("button", { class: "st-btn st-btn--sm", type: "button", text: "Add detail", onclick: function () { p.details.push("New detail"); markDirty(); render(); } })));
    p.details.forEach(function (d, di) {
      var inp = h("input", { type: "text", class: "st-input", value: d, "aria-label": "Detail " + (di + 1) });
      inp.addEventListener("input", function () { p.details[di] = inp.value; markDirty(); });
      sub.appendChild(h("div", { class: "st-row" }, inp,
        h("button", { class: "st-btn st-btn--sm st-btn--danger", type: "button", text: "Remove", onclick: function () { p.details.splice(di, 1); markDirty(); render(); } })
      ));
    });
    card.appendChild(sub);

    // keep the card header name in step while typing
    var nameInput = g.querySelectorAll("input")[1];
    if (nameInput) nameInput.addEventListener("input", function () { title.textContent = "Piece " + (i + 1) + " · " + (p.name || "Untitled"); });
    return card;
  }

  /* ---------- Events tab ---------- */
  var STATUSES = [["booked", "Booked"], ["approved", "Approved"], ["confirmed", "Confirmed"], ["accepted", "Accepted"], ["tentative", "Tentative"], ["pending", "Pending"], ["conditional", "Conditional"], ["declined", "Declined"], ["agreement", "Agreement"]];
  var PUBLIC_STATUSES = ["booked", "approved", "confirmed", "accepted"];
  function isPublicEvent(e) {
    var approved = S.data.approved.ids.indexOf(e.id) !== -1;
    var statusOk = PUBLIC_STATUSES.indexOf(e.status) !== -1;
    if (!((statusOk && e.paid === true) || approved)) return false;
    var text = String(e.name || "") + " " + String(e.venue || "");
    if (/hyatt\s*place/i.test(text)) return false;
    if (/^park[- ]?street/i.test(String(e.id || "")) || /park\s*street/i.test(String(e.name || ""))) return false;
    return true;
  }
  function slugify(s) {
    return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "stop";
  }
  function renderEvents(panel) {
    var evs = S.data.events.events;
    var approved = S.data.approved.ids;
    var pub = evs.filter(isPublicEvent).length;

    // add form
    var draft = { name: "", date: "", venue: "", city: "Jacksonville, FL" };
    var addGrid = h("div", { class: "st-add" },
      field(draft, "name", "Name", { wide: true, placeholder: "Riverside Fall Market" }),
      field(draft, "date", "Date", { type: "date" }),
      field(draft, "venue", "Venue", { wide: true, placeholder: "Riverside Artist Square" }),
      field(draft, "city", "City, FL", { placeholder: "Jacksonville, FL" }),
      h("button", {
        class: "st-btn st-btn--gold st-btn--sm st-add__btn", type: "button", text: "Add stop", onclick: function () {
          if (!draft.name.trim() || !draft.date || !draft.venue.trim() || !draft.city.trim()) { toast("Fill in name, date, venue and city to add a stop.", "bad"); return; }
          var base = slugify(draft.name) + "-" + draft.date;
          var id = base, n = 2;
          while (evs.some(function (e) { return e.id === id; })) id = base + "-" + (n++);
          evs.push({ id: id, name: draft.name.trim(), date: draft.date, start: "", end: "", venue: draft.venue.trim(), city: draft.city.trim(), status: "pending", paid: false });
          markDirty();
          render();
          toast("Stop added as Pending (hidden from the site). Open it below to set status and payment.", "good");
        }
      })
    );
    panel.appendChild(h("div", { class: "st-set" },
      h("h2", { text: evs.length + " stops · " + pub + " public right now" }),
      h("p", { class: "st-muted", text: "Add a new stop below. Click any row to edit its details, status, payment or allowlist." }),
      addGrid
    ));

    var rows = evs.map(function (e, idx) { return { e: e, idx: idx }; }).sort(function (a, b) {
      return String(b.e.date || "").localeCompare(String(a.e.date || "")) || b.idx - a.idx;
    });
    rows.forEach(function (row) {
      panel.appendChild(eventRow(row.e, row.idx, approved));
    });
  }
  function eventRow(e, idx, approved) {
    var evs = S.data.events.events;
    var badge = h("span", { class: "st-badge", text: "Hidden" });
    var allowBadge = h("span", { class: "st-badge", text: "Allowlisted" });
    var updateBadges = function () {
      var on = isPublicEvent(e);
      badge.textContent = on ? "Public" : "Hidden";
      badge.className = "st-badge" + (on ? " st-badge--public" : "");
      allowBadge.hidden = approved.indexOf(e.id) === -1;
    };
    var summary = h("summary", null,
      h("span", { class: "st-ev__date", text: (e.date || "No date") + (e.endDate ? " → " + e.endDate : "") }),
      h("span", { class: "st-ev__name", text: e.name || "(no name)" }),
      badge, allowBadge
    );
    var det = h("details", { class: "st-ev" }, summary);
    var body = h("div", { class: "st-ev__body" });
    var g = h("div", { class: "st-grid" });
    g.appendChild(field(e, "name", "Name", { wide: true }));
    var dateIn = h("label", { class: "st-field" }, h("span", { text: "Date" }));
    var dateEl = h("input", { type: "date", value: e.date || "" });
    dateEl.addEventListener("input", function () { e.date = dateEl.value; markDirty(); summary.querySelector(".st-ev__date").textContent = (e.date || "No date") + (e.endDate ? " → " + e.endDate : ""); });
    dateIn.appendChild(dateEl); g.appendChild(dateIn);
    var endIn = h("label", { class: "st-field" }, h("span", { text: "End date (multi-day stops only)" }));
    var endEl = h("input", { type: "date", value: e.endDate || "" });
    endEl.addEventListener("input", function () { e.endDate = endEl.value; markDirty(); summary.querySelector(".st-ev__date").textContent = (e.date || "No date") + (e.endDate ? " → " + e.endDate : ""); });
    endIn.appendChild(endEl); g.appendChild(endIn);
    var startIn = h("label", { class: "st-field" }, h("span", { text: "Start time (optional)" }));
    var startEl = h("input", { type: "time", value: e.start || "" });
    startEl.addEventListener("input", function () { e.start = startEl.value; markDirty(); });
    startIn.appendChild(startEl); g.appendChild(startIn);
    var timeIn = h("label", { class: "st-field" }, h("span", { text: "End time (optional)" }));
    var timeEl = h("input", { type: "time", value: e.end || "" });
    timeEl.addEventListener("input", function () { e.end = timeEl.value; markDirty(); });
    timeIn.appendChild(timeEl); g.appendChild(timeIn);
    g.appendChild(field(e, "venue", "Venue (no street address)"));
    g.appendChild(field(e, "city", "City, FL", { hint: 'Venue + city only, e.g. "Jacksonville, FL".' }));
    g.appendChild(selectField(e, "status", "Status", STATUSES, {
      onchange: function () { markDirty(); updateBadges(); }
    }));
    body.appendChild(g);

    var paid = h("input", { type: "checkbox", checked: e.paid === true });
    paid.addEventListener("change", function () { e.paid = paid.checked; markDirty(); updateBadges(); });
    var allow = h("input", { type: "checkbox", checked: approved.indexOf(e.id) !== -1 });
    allow.addEventListener("change", function () {
      var at = approved.indexOf(e.id);
      if (allow.checked && at < 0) approved.push(e.id);
      if (!allow.checked && at >= 0) approved.splice(at, 1);
      markDirty(); updateBadges();
    });
    body.appendChild(h("div", { class: "st-row" },
      h("label", { class: "st-check" }, [paid, h("span", { text: "Paid / booked with the market" })]),
      h("label", { class: "st-check" }, [allow, h("span", { text: "Approved (always shown on the home page + calendar)" })]),
      h("button", {
        class: "st-btn st-btn--sm st-btn--danger", type: "button", text: "Delete stop", onclick: function () {
          if (!confirm("Delete “" + (e.name || e.id) + "” from the season?")) return;
          evs.splice(idx, 1);
          var at = approved.indexOf(e.id); if (at >= 0) approved.splice(at, 1);
          markDirty(); render();
        }
      })
    ));
    body.appendChild(h("p", { class: "st-ev__id", text: "Event id: " + e.id + (e.series || e.kind ? " · " + [e.series, e.kind].filter(Boolean).join(" / ") : "") }));
    det.appendChild(body);
    updateBadges();
    return det;
  }

  /* ---------- Latest post tab ---------- */
  function renderLatest(panel) {
    var wrap = S.data.latest;
    var on = !!(wrap.latest && typeof wrap.latest === "object");
    var set = h("fieldset", { class: "st-set" }, h("legend", { text: "Home page latest post card" }));
    var toggle = h("input", { type: "checkbox", checked: on });
    toggle.addEventListener("change", function () {
      if (toggle.checked) wrap.latest = { platform: "instagram", permalink: "", caption: "", date: new Date().toISOString() };
      else wrap.latest = null;
      markDirty(); render();
    });
    set.appendChild(h("label", { class: "st-check" }, [toggle, h("span", { text: "Keep a latest post on file (not shown on the public site right now)" })]));
    if (!on) {
      set.appendChild(h("p", { class: "st-field__hint", text: "No post is showing right now. Turn the card on when there is a new post to promote; remember to turn it off or refresh it when it gets old (the freshness check warns after 14 days)." }));
      panel.appendChild(set);
      return;
    }
    var p = wrap.latest;
    var g = h("div", { class: "st-grid" });
    g.appendChild(selectField(p, "platform", "Platform", [["instagram", "Instagram"], ["facebook", "Facebook"], ["x", "X"], ["tiktok", "TikTok"]]));
    g.appendChild(field(p, "permalink", "Post link", { type: "url", placeholder: "Paste the post link" }));
    g.appendChild(field(p, "date", "Post date (ISO, e.g. 2026-12-20T15:00:00Z)", { wide: true, placeholder: "2026-12-20T15:00:00Z" }));
    g.appendChild(field(p, "caption", "Caption", { area: true, wide: true, rows: 4, hint: "Store links and street addresses are stripped from captions by the home page; do not paste them here." }));
    set.appendChild(g);

    var img = h("img", { class: "st-media__shot", alt: "", src: p.image || "" });
    img.hidden = !p.image;
    img.addEventListener("error", function () { img.hidden = true; });
    img.addEventListener("load", function () { img.hidden = false; });
    var pathText = h("p", { class: "st-field__hint", text: p.image ? "Image: " + p.image : "No image uploaded." });
    var ctrl = h("div", { class: "st-media__ctrl" },
      h("div", { class: "st-row" },
        uploadButton("Upload image (JPG/PNG/WebP)", "image/jpeg,image/png,image/webp", "latest-image", "latest-post", function (res) {
          p.image = res.path; img.src = res.path; img.hidden = false; pathText.textContent = "Image: " + p.image; markDirty();
        }),
        h("button", {
          class: "st-btn st-btn--sm st-btn--danger", type: "button", text: "Remove image", onclick: function () {
            delete p.image; delete p.image_w; delete p.image_h; img.hidden = true; pathText.textContent = "No image uploaded."; markDirty(); render();
          }
        })
      ),
      h("p", { class: "st-field__hint", text: "Optional, max 2.5 MB. The image is stored under /assets/latest/ (the only folder a post image may use)." }),
      pathText,
      h("div", { class: "st-grid" },
        field(p, "image_w", "Image width (px)", { type: "number", number: true }),
        field(p, "image_h", "Image height (px)", { type: "number", number: true })
      )
    );
    set.appendChild(h("div", { class: "st-media" }, img, ctrl));
    panel.appendChild(set);
  }

  /* ---------- Site & socials tab ---------- */
  function renderSite(panel) {
    var site = S.data.content.site;
    var base = h("fieldset", { class: "st-set" }, h("legend", { text: "Site" }));
    var g = h("div", { class: "st-grid" });
    g.appendChild(field(site, "email", "Contact email (mailto links and contact form)", { type: "email", wide: true, hint: "Changing this updates every mailto link, the contact form, the footer and the text on the page in one publish." }));
    g.appendChild(field(site, "footerBlurb", "Footer blurb (every page)", { area: true, wide: true, rows: 3 }));
    g.appendChild(field(site, "footerEditorial", "Footer small print", { wide: true }));
    g.appendChild(field(site, "signupNote", "Signup privacy note (home + markets)", { area: true, wide: true, rows: 3 }));
    base.appendChild(g);
    panel.appendChild(base);

    var cal = h("fieldset", { class: "st-set" }, h("legend", { text: "Calendar subscription" }));
    var cg = h("div", { class: "st-grid" });
    cg.appendChild(field(site.calendar, "title", "Heading", { wide: true }));
    cg.appendChild(field(site.calendar, "lede", "Intro", { area: true, wide: true, rows: 2 }));
    cal.appendChild(cg);
    panel.appendChild(cal);

    var soc = h("fieldset", { class: "st-set" }, h("legend", { text: "Social links" }));
    soc.appendChild(h("p", { class: "st-field__hint", text: "Footer tick = listed in the footer of every page. Landing tick = icon tile on the home page at /. Leave the URL blank to hide a network. Icons exist for Instagram, TikTok, Facebook, Threads, X, Pinterest and YouTube." }));
    site.socials.forEach(function (s) {
      var sub = h("div", { class: "st-sub" });
      sub.appendChild(h("div", { class: "st-sub__head" }, h("span", { text: s.label || s.id }), h("span", { class: "st-badge", text: s.id })));
      var sg = h("div", { class: "st-grid" });
      sg.appendChild(field(s, "label", "Name"));
      sg.appendChild(field(s, "url", "URL", { type: "url", placeholder: "Paste the full https link" }));
      sg.appendChild(field(s, "aria", "Screen-reader label (landing tile)", { wide: true }));
      sub.appendChild(sg);
      sub.appendChild(h("div", { class: "st-row" }, checkField(s, "footer", "Show in footer"), checkField(s, "landing", "Show on landing page")));
      soc.appendChild(sub);
    });
    panel.appendChild(soc);
  }

  /* ---------- publish ---------- */
  function publish() {
    if (S.busy || !S.data) return;
    S.busy = true;
    markDirty();
    api("/api/admin/publish", { method: "POST", body: doc() }).then(function (res) {
      S.busy = false;
      showErrors([]);
      var msg = res.changed && res.changed.length ? "Published " + res.changed.length + " file" + (res.changed.length === 1 ? "" : "s") + "." + (res.removed && res.removed.length ? " " + res.removed.length + " page file" + (res.removed.length === 1 ? "" : "s") + " removed from the live site." : "") : (res.message || "Nothing changed.");
      toast(msg + (res.url ? " Commit " + String(res.commit).slice(0, 7) + " — the live site updates in a moment." : ""), "good");
      return loadState();
    }).catch(function (e) {
      S.busy = false;
      markDirty();
      if (e.data && e.data.errors && e.data.errors.length) {
        showErrors(e.data.errors);
        toast("Nothing was published — fix the errors listed at the top.", "bad");
      } else if (e.status === 401) {
        S.session = { configured: true }; showLogin(S.session);
        toast("Your session expired. Sign in again — unsaved edits may be lost.", "bad");
      } else if (e.status === 409) {
        toast("The site changed on the server while you were editing. Reload and apply your edits again.", "bad");
      } else {
        toast("Publish failed (" + (e.message || "error") + "). Nothing was changed.", "bad");
      }
    });
  }

  /* ---------- wiring ---------- */
  function boot() {
    api("/api/admin/session").then(function (s) {
      S.session = s;
      if (s.authenticated && s.configured) enterApp(s);
      else showLogin(s);
    }).catch(function () { showOnly("offline-view"); });

    $("#login-form").addEventListener("submit", function (ev) {
      ev.preventDefault();
      var input = $("#login-password");
      var msg = $("#login-msg");
      var btn = $("#login-btn");
      if (!input.value) { msg.textContent = "Enter the Studio password."; input.focus(); return; }
      btn.disabled = true;
      msg.className = "st-msg";
      msg.textContent = "Signing in…";
      api("/api/admin/session", { method: "POST", body: { password: input.value } }).then(function (res) {
        input.value = "";
        btn.disabled = false;
        S.session = res;
        enterApp(res);
      }).catch(function (e) {
        btn.disabled = false;
        msg.className = "st-msg";
        if (e.status === 429) msg.textContent = "Too many attempts. Wait a few minutes and try again.";
        else if (e.status === 401) msg.textContent = "That password is not right.";
        else if (e.status === 503) msg.textContent = "Studio is not configured on this server.";
        else msg.textContent = "Could not sign in (" + (e.message || "error") + ").";
      });
    });

    $("#logout-btn").addEventListener("click", function () {
      if (isDirty() && !confirm("You have unsaved changes. Log out anyway?")) return;
      S.clean = JSON.stringify(doc());
      api("/api/admin/session", { method: "DELETE" }).catch(function () {}).then(function () { location.reload(); });
    });
    $("#reload-btn").addEventListener("click", function () {
      if (isDirty() && !confirm("Discard your unsaved changes and reload from the server?")) return;
      loadState().then(function () { toast("Reloaded from the server."); });
    });
    $("#publish-btn").addEventListener("click", publish);
    window.addEventListener("beforeunload", function (ev) {
      if (isDirty()) { ev.preventDefault(); ev.returnValue = ""; }
    });
  }

  boot();
})();
