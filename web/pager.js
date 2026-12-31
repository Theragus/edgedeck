/* Seiten wechseln: horizontal wischen (Touch), Mausrad oder Punkte antippen.
 * Beim Wischen erscheint unten eine Minikarte aller Seiten mit einem Sichtfenster, das live mitläuft. */
(function () {
  var pager, pages, dots = [], mmPages = [], win, minimap, hideTimer, wheelLock = 0, lastPage = -1;

  function pageFloat() { return pager.scrollLeft / Math.max(1, pager.clientWidth); }
  function current() { return Math.round(pageFloat()); }

  function goTo(i, smooth) {
    i = Math.max(0, Math.min(pages.length - 1, i));
    pager.scrollTo({ left: i * pager.clientWidth, behavior: smooth ? "smooth" : "auto" });
  }

  function labelOf(panel) {
    if (panel.getAttribute("data-label")) return panel.getAttribute("data-label");
    var t = panel.querySelector(".panel-title span:nth-child(2)");
    return t ? t.textContent : "";
  }

  function build() {
    var dotBox = document.getElementById("pagerDots");
    var mm = document.getElementById("mmPages");
    dotBox.textContent = "";
    mm.textContent = "";
    dots = [];
    mmPages = [];
    pages.forEach(function (page, i) {
      var d = document.createElement("button");
      d.type = "button";
      d.setAttribute("aria-label", page.getAttribute("data-name") || "Seite " + (i + 1));
      d.addEventListener("click", function () { goTo(i, true); });
      dotBox.appendChild(d);
      dots.push(d);

      var mp = document.createElement("div");
      mp.className = "mm-page";
      page.querySelectorAll(":scope > .panel").forEach(function (panel) {
        var m = document.createElement("div");
        m.className = "mm-mod";
        m.style.gridColumn = panel.style.gridColumn;
        m.style.gridRow = panel.style.gridRow;
        // the widget's own icon in its own color (easier to spot than a cut-off name); name stays for screen readers
        var ico = panel.querySelector(".panel-title .pt-icon");
        var name = ico && ico.getAttribute("data-icon");
        m.setAttribute("aria-label", labelOf(panel));
        if (name && window.Icons && Icons[name]) {
          m.innerHTML = '<span class="mm-ico">' + Icons[name] + "</span>";
          m.style.color = getComputedStyle(ico).color;
        } else m.textContent = labelOf(panel);
        mp.appendChild(m);
      });
      mm.appendChild(mp);
      mmPages.push(mp);
    });
  }

  function update() {
    var f = pageFloat();
    var i = Math.floor(f);
    var frac = f - i;
    var a = mmPages[Math.max(0, Math.min(i, mmPages.length - 1))];
    var b = mmPages[Math.max(0, Math.min(i + 1, mmPages.length - 1))];
    if (a && b) {
      win.style.left = (a.offsetLeft + (b.offsetLeft - a.offsetLeft) * frac) + "px";
      win.style.width = a.offsetWidth + "px";
    }
    var c = current();
    dots.forEach(function (d, k) { d.classList.toggle("active", k === c); });
    if (c !== lastPage) {
      lastPage = c;
      if (window.EdgeLayout) EdgeLayout.focus(c); // live panels of widgets on several pages move here
      window.dispatchEvent(new CustomEvent("edgedeck:page", { detail: c }));
    }
  }

  function onScroll() {
    // a swipe starts: bring the copies of widgets that are on several pages up to date first
    if (!minimap.classList.contains("show") && window.EdgeLayout) EdgeLayout.refreshMirrors();
    update();
    minimap.classList.add("show");
    clearTimeout(hideTimer);
    hideTimer = setTimeout(function () {
      minimap.classList.remove("show");
      try { sessionStorage.setItem("edgedeck.page", String(current())); } catch (e) { /* ignore */ }
    }, 1200);
  }

  function onWheel(ev) {
    // Mausrad (vertikal) blättert seitenweise; Scrollen innerhalb von Listen bleibt erhalten.
    if (Math.abs(ev.deltaY) <= Math.abs(ev.deltaX)) return;
    var el = ev.target;
    while (el && el !== pager) {
      if (el.scrollHeight > el.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return;
      el = el.parentElement;
    }
    ev.preventDefault();
    var now = Date.now();
    if (now < wheelLock) return;
    wheelLock = now + 450;
    goTo(current() + (ev.deltaY > 0 ? 1 : -1), true);
  }

  document.addEventListener("DOMContentLoaded", function () {
    pager = document.getElementById("pager");
    pages = Array.prototype.slice.call(pager.querySelectorAll(":scope > .page"));
    win = document.getElementById("mmWindow");
    minimap = document.getElementById("minimap");
    build();
    var saved = 0;
    try { saved = Number(sessionStorage.getItem("edgedeck.page")) || 0; } catch (e) { /* ignore */ }
    goTo(saved, false);
    update();
    pager.addEventListener("scroll", onScroll, { passive: true });
    pager.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("resize", function () { goTo(current(), false); update(); });
    // pages added/removed/rearranged (layout.js): rebuild dots + minimap, stay on a valid page
    window.addEventListener("edgedeck:layout", function () {
      var keep = current();
      pages = Array.prototype.slice.call(pager.querySelectorAll(":scope > .page"));
      build();
      lastPage = -1;
      goTo(Math.min(keep, pages.length - 1), false);
      update();
    });
  });

  window.EdgePager = { goTo: goTo, current: current, pages: function () { return pages; } };
})();
