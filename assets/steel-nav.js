/* ☰ Full-screen menu: open/close, Esc close, focus kept inside while open, aria-expanded kept in sync. */
(function () {
  var btn = document.getElementById("smenu-btn"), menu = document.getElementById("smenu");
  if (!btn || !menu) return;
  var closeBtn = document.getElementById("smenu-close"), last = null, t = null;
  function links() { return menu.querySelectorAll('a[href],button:not([disabled])'); }
  function open() {
    clearTimeout(t); last = document.activeElement;
    menu.hidden = false;
    requestAnimationFrame(function () { requestAnimationFrame(function () { menu.classList.add("is-open"); }); });
    btn.setAttribute("aria-expanded", "true"); btn.setAttribute("aria-label", "Close menu");
    document.body.classList.add("st-lock");
    var first = menu.querySelector(".smenu__list a") || closeBtn;
    if (first) setTimeout(function () { first.focus({ preventScroll: true }); }, 60);
  }
  function close(noFocus) {
    menu.classList.remove("is-open");
    btn.setAttribute("aria-expanded", "false"); btn.setAttribute("aria-label", "Open menu");
    document.body.classList.remove("st-lock");
    t = setTimeout(function () { menu.hidden = true; }, 300);
    if (!noFocus && last && last.focus) last.focus({ preventScroll: true });
  }
  function isOpen() { return btn.getAttribute("aria-expanded") === "true"; }
  btn.addEventListener("click", function () { isOpen() ? close() : open(); });
  if (closeBtn) closeBtn.addEventListener("click", function () { close(); });
  menu.addEventListener("click", function (e) { var a = e.target.closest && e.target.closest("a[href]"); if (a) close(true); });
  document.addEventListener("keydown", function (e) {
    if (!isOpen()) return;
    if (e.key === "Escape") { e.preventDefault(); close(); return; }
    if (e.key === "Tab") {
      var f = links(); if (!f.length) return;
      var a = f[0], z = f[f.length - 1];
      if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
      else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
    }
  });
})();

/* Dark / light toggle in the top bar (every page that loads this file). Saved in localStorage "jsj-theme";
   /assets/theme-init.js applies the saved choice before first paint. The menu carries no theme control. */
(function () {
  var tools = document.querySelector(".sbar__tools");
  if (!tools) return;
  var KEY = "jsj-theme";
  var mq = window.matchMedia ? matchMedia("(prefers-color-scheme: light)") : null;
  var NS = "http://www.w3.org/2000/svg";
  function pref() { var t = "dark"; try { t = localStorage.getItem(KEY) || "dark"; } catch (e) {} return (t === "light" || t === "auto") ? t : "dark"; }
  function eff(t) { return t === "auto" ? (mq && mq.matches ? "light" : "dark") : t; }
  function icon(cls, parts) {
    var s = document.createElementNS(NS, "svg");
    s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true"); s.setAttribute("focusable", "false");
    s.setAttribute("class", cls);
    parts.forEach(function (d) {
      var p = document.createElementNS(NS, d.circle ? "circle" : "path");
      if (d.circle) { p.setAttribute("cx", "12"); p.setAttribute("cy", "12"); p.setAttribute("r", "4"); }
      else p.setAttribute("d", d);
      s.appendChild(p);
    });
    return s;
  }
  var btn = document.createElement("button");
  btn.type = "button"; btn.className = "sbar__theme"; btn.id = "theme-btn";
  btn.appendChild(icon("ico-sun", [{ circle: true }, "M12 2v2.5M12 19.5V22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M2 12h2.5M19.5 12H22M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"]));
  btn.appendChild(icon("ico-moon", ["M20.5 14.2A8.6 8.6 0 0 1 9.8 3.5a8.6 8.6 0 1 0 10.7 10.7z"]));
  function sync() {
    var light = eff(pref()) === "light";
    var lbl = light ? "Switch to dark theme" : "Switch to light theme";
    btn.setAttribute("aria-label", lbl); btn.setAttribute("title", lbl);
    btn.setAttribute("aria-pressed", light ? "true" : "false");
  }
  function apply(t) {
    var d = document.documentElement, e = eff(t);
    d.setAttribute("data-theme", e); d.setAttribute("data-theme-pref", t);
    var m = document.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute("content", e === "light" ? "#F6F1E8" : "#0B0B0D");
    sync();
  }
  btn.addEventListener("click", function () {
    var next = eff(pref()) === "light" ? "dark" : "light";
    try { localStorage.setItem(KEY, next); } catch (e) {}
    apply(next);
  });
  var burger = document.getElementById("smenu-btn");
  if (burger && burger.parentNode === tools) tools.insertBefore(btn, burger); else tools.appendChild(btn);
  if (mq) {
    var onChange = function () { if (pref() === "auto") apply("auto"); };
    if (mq.addEventListener) mq.addEventListener("change", onChange); else if (mq.addListener) mq.addListener(onChange);
  }
  apply(pref());
})();
