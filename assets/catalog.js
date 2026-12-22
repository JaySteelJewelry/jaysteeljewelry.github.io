/* JAY STEEL JEWELRY — collection filters.
   All six pieces are static HTML and visible with JavaScript off. With JavaScript on, the filter bar appears
   and narrows the grid without a page reload. Only `hidden` and element text are touched. */
(function () {
  "use strict";
  var bar = document.getElementById("piece-filters");
  if (!bar) return;
  var cards = Array.prototype.slice.call(document.querySelectorAll("#pieces [data-category]"));
  var count = document.getElementById("piece-count");
  var buttons = Array.prototype.slice.call(bar.querySelectorAll("button[data-filter]"));

  function apply(filter) {
    var shown = 0;
    cards.forEach(function (card) {
      var on = filter === "all" || card.getAttribute("data-category") === filter;
      // The grid items are the <li> wrappers: hide the wrapper so filtered cards leave no empty cells.
      var slot = card.closest ? card.closest("li") : null;
      (slot || card).hidden = !on;
      if (on) shown += 1;
    });
    buttons.forEach(function (b) { b.setAttribute("aria-pressed", b.getAttribute("data-filter") === filter ? "true" : "false"); });
    if (count) count.textContent = shown + (shown === 1 ? " piece" : " pieces");
  }

  buttons.forEach(function (b) {
    b.addEventListener("click", function () { apply(b.getAttribute("data-filter")); });
  });

  bar.hidden = false;
  apply("all");
})();
