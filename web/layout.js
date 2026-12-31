/* Layout: verteilt die Panels aus index.html auf Seiten (gespeichertes Layout aus layout.json oder Standard).
 * Jede Seite ist ein Raster aus 12 Spalten und 2 Reihen. Widgets haben feste Größen (S/K/M/L = Spalten x Reihen,
 * siehe data-sizes in index.html) und einen festen Platz (col/row) - Lücken zwischen Widgets bleiben frei.
 * Läuft direkt beim Laden (vor dem ersten Zeichnen), damit das alte Layout nicht aufblitzt.
 * Die Panels werden nur verschoben, nie neu erzeugt - die Module behalten ihre Elemente. */
window.EdgeLayout = (function () {
  "use strict";
  var COLS = 12;
  var ROWS = 2;
  var MAX_PAGES = 6; // more page buttons do not fit into the right bar
  var SIZE_ORDER = ["s", "k", "m", "l"];
  var SIZE_NAMES = { s: "Klein", k: "Kompakt", m: "Mittel", l: "Groß" };
  var pager = document.getElementById("pager");
  var store = document.getElementById("widgetStore");
  var catalog = {}; // widget id -> { id, el, label, title, icon, sizes: { s: {cols, rows} ... }, size }
  var order = []; // widget ids in the order of index.html
  var defaults = { version: 3, pages: [] };
  var saved = null; // layout from the server (null = Standard)
  var shown = null; // layout currently on screen
  var held = false; // editor active: server updates do not touch the screen

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  // ---------------------------------------------------------------- grid helpers (same rules as server/layout.js)

  // old (version 2) rule, only for converting layouts without positions and for the markup default
  function legacyPositions(items) {
    var x = 0;
    var open = null;
    return items.map(function (w) {
      var p;
      if (w.rows >= 2) {
        open = null;
        p = { col: x, row: 0 };
        x += w.cols;
      } else if (open) {
        p = { col: open.col, row: 1 };
        x = open.col + Math.max(open.cols, w.cols);
        open = null;
      } else {
        p = { col: x, row: 0 };
        open = { col: x, cols: w.cols };
        x += w.cols;
      }
      return p;
    });
  }

  // true if w (cols/rows at col/row) is inside the grid and overlaps none of `placed` (skipId is ignored)
  function fitsAt(placed, w, skipId) {
    if (w.col < 0 || w.row < 0 || w.col + w.cols > COLS || w.row + w.rows > ROWS) return false;
    return placed.every(function (o) {
      return o.id === skipId || o.id === w.id ||
        w.col >= o.col + o.cols || o.col >= w.col + w.cols || w.row >= o.row + o.rows || o.row >= w.row + w.rows;
    });
  }

  // every cell where w fits, top row first, left to right
  function freeSpots(placed, w, skipId) {
    var out = [];
    for (var row = 0; row + w.rows <= ROWS; row++) {
      for (var col = 0; col + w.cols <= COLS; col++) {
        if (fitsAt(placed, { id: w.id, cols: w.cols, rows: w.rows, col: col, row: row }, skipId)) out.push({ col: col, row: row });
      }
    }
    return out;
  }

  // A free spot for w when its wanted place (near) is taken; null = no room on the page.
  // Used when a widget is dropped on a taken place, grows with S/K/M/L, or comes in from "Widget hinzufügen".
  // Rule: simply the first free spot, top row first, left to right.
  function nearestSpot(placed, w, near, skipId) {
    var spots = freeSpots(placed, w, skipId);
    return spots.length ? spots[0] : null;
  }

  // 2 x 12 map of taken cells
  function occupancy(widgets, skipId) {
    var grid = [[], []];
    widgets.forEach(function (w) {
      if (w.id === skipId) return;
      for (var r = w.row; r < w.row + w.rows; r++) for (var c = w.col; c < w.col + w.cols; c++) grid[r][c] = w.id;
    });
    return grid;
  }

  function place(el, p, cols, rows) {
    el.style.gridColumn = p.col + 1 + " / span " + cols;
    el.style.gridRow = p.row + 1 + " / span " + rows;
  }

  // ---------------------------------------------------------------- catalog + default layout from the markup

  function parseSizes(text) {
    var out = {};
    String(text || "").split(",").forEach(function (part) {
      var m = /^\s*([skml])\s*:\s*(\d{1,2})x([12])\s*$/.exec(part);
      if (m) out[m[1]] = { cols: Math.min(COLS, Number(m[2])), rows: Number(m[3]) };
    });
    return out;
  }

  Array.prototype.forEach.call(pager.querySelectorAll(":scope > .page"), function (page, i) {
    var pg = {
      id: page.getAttribute("data-page-id") || "seite-" + (i + 1),
      name: page.getAttribute("data-name") || "Seite " + (i + 1),
      icon: page.getAttribute("data-page-icon") || "grid",
      widgets: []
    };
    Array.prototype.forEach.call(page.querySelectorAll(":scope > .panel[id^='p-']"), function (el) {
      var id = el.id.slice(2);
      var title = el.querySelector(".panel-title span:nth-child(2)");
      var ico = el.querySelector(".panel-title .pt-icon");
      var sizes = parseSizes(el.getAttribute("data-sizes"));
      if (!Object.keys(sizes).length) sizes = { m: { cols: 4, rows: 2 } };
      var def = sizes[el.getAttribute("data-size")] ? el.getAttribute("data-size") : Object.keys(sizes)[0];
      catalog[id] = {
        id: id, el: el, sizes: sizes, size: def,
        label: el.getAttribute("data-label") || id,
        title: title ? title.textContent : id,
        icon: ico ? ico.getAttribute("data-icon") : "grid"
      };
      order.push(id);
      pg.widgets.push(entry(id, def));
    });
    legacyPositions(pg.widgets).forEach(function (pos, k) { pg.widgets[k].col = pos.col; pg.widgets[k].row = pos.row; });
    defaults.pages.push(pg);
  });
  // widgets that exist but are not on a page by default (added in the editor)
  Array.prototype.forEach.call(store.querySelectorAll(":scope > .panel[id^='p-']"), function (el) {
    var id = el.id.slice(2);
    var title = el.querySelector(".panel-title span:nth-child(2)");
    var ico = el.querySelector(".panel-title .pt-icon");
    var sizes = parseSizes(el.getAttribute("data-sizes"));
    if (!Object.keys(sizes).length) sizes = { s: { cols: 3, rows: 1 } };
    catalog[id] = {
      id: id, el: el, sizes: sizes, size: sizes[el.getAttribute("data-size")] ? el.getAttribute("data-size") : Object.keys(sizes)[0],
      label: el.getAttribute("data-label") || id,
      title: title ? title.textContent : id,
      icon: ico ? ico.getAttribute("data-icon") : "grid"
    };
    order.push(id);
  });

  // a widget of the layout: size letter, its cells, and (if given) its place on the grid
  function entry(id, size, pos) {
    var s = catalog[id].sizes[size];
    var e = { id: id, size: size, cols: s.cols, rows: s.rows };
    if (pos) { e.col = pos.col; e.row = pos.row; }
    return e;
  }
  function sizeList(id) { return SIZE_ORDER.filter(function (k) { return catalog[id].sizes[k]; }); }

  // a size from a saved layout: its own size letter, or (older layouts) the size closest to its width
  function pickSize(m, w) {
    if (w.size && m.sizes[w.size]) return w.size;
    var cols = Number(w.cols || w.span);
    var rows = Number(w.rows) === 1 ? 1 : 2;
    if (!cols) return m.size;
    var best = null;
    sizeList(m.id).forEach(function (k) {
      var s = m.sizes[k];
      var d = Math.abs(s.cols - cols) + (s.rows === rows ? 0 : 6);
      if (!best || d < best.d) best = { k: k, d: d };
    });
    return best ? best.k : m.size;
  }

  // ---------------------------------------------------------------- make any layout fit what this page can show

  function sanitize(input) {
    var src = input && Array.isArray(input.pages) && input.pages.length ? input : defaults;
    var seenPage = {};
    var seenWidget = {};
    var pages = src.pages.slice(0, MAX_PAGES).map(function (p, i) {
      p = p || {};
      var id = String(p.id || "");
      if (!/^[a-z0-9-]{1,32}$/.test(id) || seenPage[id]) {
        id = "seite-" + (i + 1);
        while (seenPage[id]) id += "-b";
      }
      seenPage[id] = true;
      var list = [];
      (Array.isArray(p.widgets) ? p.widgets : []).forEach(function (w) {
        var m = w && catalog[w.id];
        // unknown (e.g. removed from the code) or twice on this page; other pages may have it too
        if (!m || seenWidget[i + ":" + w.id]) return;
        seenWidget[i + ":" + w.id] = true;
        var hasPos = isInt(w.col) && isInt(w.row);
        list.push({ m: m, size: pickSize(m, w), pos: hasPos ? { col: w.col, row: w.row } : null });
      });
      // version 2 page (no positions at all): convert with the old packing rule
      if (list.length && list.every(function (x) { return !x.pos; })) {
        var old = legacyPositions(list.map(function (x) { return entry(x.m.id, x.size); }));
        list.forEach(function (x, k) { x.pos = old[k]; });
      }
      var widgets = [];
      list.forEach(function (x) { var w = settle(widgets, x.m.id, x.size, x.pos); if (w) widgets.push(w); });
      widgets.sort(function (a, b) { return a.col - b.col || a.row - b.row; }); // reading order for the DOM
      return {
        id: id,
        name: String(p.name || "").trim().slice(0, 40) || "Seite " + (i + 1),
        icon: /^[A-Za-z]{1,24}$/.test(String(p.icon || "")) && window.Icons && Icons[p.icon] ? String(p.icon) : "grid",
        widgets: widgets
      };
    });
    return { version: 3, pages: pages };
  }

  function isInt(v) { return typeof v === "number" && isFinite(v) && Math.floor(v) === v; }

  // put a widget on the page: at its own place if free, else the nearest free place, else a smaller size
  // (same search again); null = no room at all (the widget goes back to "Widget hinzufügen")
  function settle(placed, id, size, pos) {
    var sizes = sizeList(id);
    for (var k = sizes.indexOf(size); k >= 0; k--) {
      var w = entry(id, sizes[k], pos);
      if (pos && fitsAt(placed, w)) return w;
      var spot = nearestSpot(placed, w, pos);
      if (spot) return entry(id, sizes[k], spot);
    }
    return null;
  }

  // ---------------------------------------------------------------- live panel + mirrors
  // A widget may sit on several pages, but its panel (with the ids the module code talks to) exists once.
  // It always sits on the page being looked at; the other pages show a mirror: a copy without ids
  // (ids moved to data-mid, which app.css matches too), not tappable. When the page changes, the live
  // panel moves there and leaves a fresh mirror behind. In the editor (held) nothing moves on its own.

  var currentPage = 0;
  try { currentPage = Number(sessionStorage.getItem("edgedeck.page")) || 0; } catch (e) { /* ignore */ }

  function setPlacement(el, w) {
    el.toggleAttribute("data-divider", w.col > 0);
    el.setAttribute("data-size", w.size);
    el.setAttribute("data-cols", w.cols);
    el.setAttribute("data-rows", w.rows);
    place(el, w, w.cols, w.rows);
  }

  function snapshot(id) {
    var c = catalog[id].el.cloneNode(true);
    [c].concat(Array.prototype.slice.call(c.querySelectorAll("[id]"))).forEach(function (el) {
      if (!el.id) return;
      el.setAttribute("data-mid", el.id);
      el.removeAttribute("id");
    });
    Array.prototype.forEach.call(c.querySelectorAll(".ed-ov"), function (o) { o.parentNode.removeChild(o); });
    c.classList.remove("ed-dragging");
    c.style.width = c.style.height = c.style.left = c.style.top = "";
    c.classList.add("mirror");
    c.setAttribute("data-w", id);
    if (!held) { c.setAttribute("inert", ""); c.setAttribute("aria-hidden", "true"); } // the editor needs its overlay
    return c;
  }

  function pageEls() { return Array.prototype.slice.call(pager.querySelectorAll(":scope > .page")); }
  function entryOn(p, id) {
    var pg = shown && shown.pages[p];
    return pg ? pg.widgets.filter(function (w) { return w.id === id; })[0] || null : null;
  }

  // the element showing widget id on page p (live panel or mirror)
  function nodeAt(p, id) {
    var sec = pageEls()[p];
    if (!sec) return null;
    var el = catalog[id] && catalog[id].el;
    if (el && el.parentNode === sec) return el;
    return sec.querySelector(':scope > .mirror[data-w="' + id + '"]');
  }

  // put the live panels on page p (called by the pager when the page changes)
  function focus(p) {
    currentPage = p;
    if (held || !shown || !shown.pages[p]) return;
    var secs = pageEls();
    var moved = false;
    shown.pages[p].widgets.forEach(function (w) {
      var el = catalog[w.id].el;
      if (el.parentNode === secs[p]) return;
      var from = secs.indexOf(el.parentNode);
      var old = from >= 0 ? entryOn(from, w.id) : null;
      if (old) { var m = snapshot(w.id); setPlacement(m, old); el.parentNode.replaceChild(m, el); }
      var mirror = nodeAt(p, w.id);
      setPlacement(el, w);
      if (mirror) secs[p].replaceChild(el, mirror); else secs[p].appendChild(el);
      moved = true;
    });
    if (moved) window.dispatchEvent(new CustomEvent("edgedeck:widgets", { detail: p }));
  }

  // copy the live panels into their mirrors again (before a swipe shows a neighbouring page)
  function refreshMirrors() {
    if (held) return;
    var mirrors = pager.querySelectorAll(".page > .mirror");
    if (!mirrors.length) return;
    Array.prototype.forEach.call(mirrors, function (old) {
      var id = old.getAttribute("data-w");
      if (!catalog[id]) return;
      var m = snapshot(id);
      m.toggleAttribute("data-divider", old.hasAttribute("data-divider"));
      ["data-size", "data-cols", "data-rows"].forEach(function (a) { m.setAttribute(a, old.getAttribute(a)); });
      m.style.gridColumn = old.style.gridColumn;
      m.style.gridRow = old.style.gridRow;
      old.parentNode.replaceChild(m, old);
    });
    // Let size-dependent widgets adapt their copies to the destination grid.
    window.dispatchEvent(new CustomEvent("edgedeck:mirrors"));
  }

  // ---------------------------------------------------------------- put the panels where the layout says

  function apply(layout) {
    var lay = sanitize(layout);
    var pages = pageEls();
    while (pages.length < lay.pages.length) {
      var sec = document.createElement("section");
      sec.className = "page";
      pager.appendChild(sec);
      pages.push(sec);
    }
    // where each live panel goes: the page being looked at if the widget is there, else its first page
    var cur = Math.max(0, Math.min(currentPage, lay.pages.length - 1));
    var home = {};
    lay.pages.forEach(function (pg, i) {
      pg.widgets.forEach(function (w) { if (!(w.id in home) || i === cur) home[w.id] = i; });
    });
    lay.pages.forEach(function (pg, i) {
      var sec = pages[i];
      // the page belongs to the layout: drop editor helpers, old mirrors and stray text
      Array.prototype.slice.call(sec.childNodes).forEach(function (n) {
        if (!(n.nodeType === 1 && n.classList.contains("panel")) || n.classList.contains("mirror")) sec.removeChild(n);
      });
      sec.setAttribute("data-page-id", pg.id);
      sec.setAttribute("data-name", pg.name);
      sec.setAttribute("data-page-icon", pg.icon);
    });
    // live panels first (mirrors are copies of them, so they need their final place and size)
    lay.pages.forEach(function (pg, i) {
      pg.widgets.forEach(function (w) {
        if (home[w.id] !== i) return;
        var el = catalog[w.id].el;
        setPlacement(el, w);
        if (el.parentNode !== pages[i]) pages[i].appendChild(el);
      });
    });
    lay.pages.forEach(function (pg, i) {
      pg.widgets.forEach(function (w, k) {
        var el = home[w.id] === i ? catalog[w.id].el : snapshot(w.id);
        setPlacement(el, w);
        var at = pages[i].children[k];
        if (at !== el) pages[i].insertBefore(el, at || null);
      });
    });
    order.forEach(function (id) {
      var el = catalog[id].el;
      if (!(id in home) && el.parentNode !== store) store.appendChild(el);
    });
    for (var j = lay.pages.length; j < pages.length; j++) pager.removeChild(pages[j]);
    shown = lay;
    window.dispatchEvent(new CustomEvent("edgedeck:layout", { detail: clone(lay) }));
    return clone(lay);
  }

  // server says: this is the saved layout now (save in the editor, edit of layout.json, reconnect)
  function onServer(layout) {
    saved = layout || null;
    if (held) return;
    var next = sanitize(saved || defaults);
    if (JSON.stringify(next) !== JSON.stringify(shown)) apply(next);
  }

  saved = window.EDGE_LAYOUT || null;
  apply(saved || defaults);

  return {
    COLS: COLS,
    ROWS: ROWS,
    MAX_PAGES: MAX_PAGES,
    SIZE_NAMES: SIZE_NAMES,
    apply: apply,
    sanitize: sanitize,
    onServer: onServer,
    hold: function (on) { held = Boolean(on); },
    catalog: function () { return catalog; },
    order: function () { return order.slice(); },
    sizes: sizeList,
    entry: entry,
    fitsAt: fitsAt,
    freeSpots: freeSpots,
    nearestSpot: nearestSpot,
    occupancy: occupancy,
    settle: settle,
    place: place,
    focus: focus,
    refreshMirrors: refreshMirrors,
    nodeAt: nodeAt,
    defaults: function () { return sanitize(defaults); },
    saved: function () { return sanitize(saved || defaults); },
    current: function () { return clone(shown); },
    pageElements: function () { return Array.prototype.slice.call(pager.querySelectorAll(":scope > .page")); }
  };
})();
