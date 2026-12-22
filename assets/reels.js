/* JAY STEEL JEWELRY — quiet product reels.
   Every video shows its poster first. A clip plays only while it is on screen, never under reduced-motion,
   and pauses when the tab is hidden or the visitor saves data. No audio, no controls, no layout shift. */
(function () {
  "use strict";
  var videos = Array.prototype.slice.call(document.querySelectorAll("video[data-reel]"));
  if (!videos.length) return;

  var reduce = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  var conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  var saveData = !!(conn && conn.saveData);
  // Leave the posters in place: no clip loads and nothing needs to stop.
  if (reduce || saveData) return;

  var visible = [];
  function play(v) {
    if (!v.paused) return;
    if (v.preload === "none") v.preload = "auto";
    var p = v.play();
    if (p && typeof p.catch === "function") p.catch(function () {});
  }
  function pause(v) { if (!v.paused) v.pause(); }

  if (!("IntersectionObserver" in window)) {
    // Very old browser: leave the posters in place. They carry the same product information.
    return;
  }

  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      var v = entry.target;
      var i = visible.indexOf(v);
      if (entry.isIntersecting) {
        if (i < 0) visible.push(v);
        if (!document.hidden) play(v);
      } else {
        if (i >= 0) visible.splice(i, 1);
        pause(v);
      }
    });
  }, { rootMargin: "120px 0px", threshold: 0.2 });

  videos.forEach(function (v) {
    v.muted = true;
    v.playsInline = true;
    if (v.preload === "none") v.preload = "metadata";
    io.observe(v);
  });

  document.addEventListener("visibilitychange", function () {
    if (document.hidden) videos.forEach(pause);
    else visible.forEach(function (v) { if (!document.hidden) play(v); });
  });
})();
