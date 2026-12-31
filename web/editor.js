/* Bearbeiten-Modus (Stift in der rechten Leiste).
 * Widgets ziehen (am Bildschirmrand halten = Nachbarseite), Breite mit −/+, × entfernt, "+" fügt hinzu;
 * Seiten anlegen, umbenennen, Symbol wählen, verschieben, löschen. Alles passiert in einem Entwurf -
 * erst "Fertig" speichert ihn auf dem Server (layout.json). Der Entwurf übersteht ein Neuladen der Seite. */
(function () {
  "use strict";
  var COLS = EdgeLayout.COLS;
  var MAX_PAGES = EdgeLayout.MAX_PAGES;
  var DRAFT_KEY = "edgedeck.layoutDraft";
  var PAGE_ICONS = ["home", "clock", "weather", "music", "play", "game", "voice", "spark", "download", "code", "bell", "star", "grid", "list"];
  var EDGE_ZONE = 90; // px at the left/right edge that flip the page while dragging

  var $ = function (id) { return document.getElementById(id); };
  var editing = false;
  var draft = null; // { version, pages: [{ id, name, icon, widgets: [{ id, size, cols, rows }] }] }
  var draftIsDefault = false; // "Standard" chosen and not changed since -> save as "no layout.json"
  var saving = false;
  var drag = null;
  var paletteFor = 0;
  var confirmTimers = {};

  var ROWS = EdgeLayout.ROWS;
  function cat() { return EdgeLayout.catalog(); }
  function used(pg) { return pg.widgets.reduce(function (n, w) { return n + w.cols * w.rows; }, 0); }
  // where widget `id` in `size` can go on a page: at `near` if that is free, else the nearest free place
  function spotFor(widgets, id, size, near) {
    var w = EdgeLayout.entry(id, size, near);
    if (near && EdgeLayout.fitsAt(widgets, w, id)) return { col: near.col, row: near.row };
    return EdgeLayout.nearestSpot(widgets, w, near, id);
  }
  function pageIndex() { return Math.max(0, Math.min(EdgePager.current(), draft.pages.length - 1)); }
  function pageEl(i) { return EdgeLayout.pageElements()[i]; }
  // a widget can be on several pages: always look it up on one page
  function find(p, id) {
    var pg = draft.pages[p];
    if (!pg) return null;
    for (var i = 0; i < pg.widgets.length; i++) if (pg.widgets[i].id === id) return { p: p, i: i };
    return null;
  }
  // page of an element on the screen (live panel or mirror); -1 = not on a page
  function pageOf(node) { return EdgeLayout.pageElements().indexOf(node.parentNode); }
  function hint(msg) { EdgeDeck.toast("Bearbeiten", msg, false, null, 4); }
  function show(el, on) { if (on) el.removeAttribute("hidden"); else el.setAttribute("hidden", "hidden"); }

  function persist() {
    try {
      if (editing) sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ layout: draft, isDefault: draftIsDefault }));
      else sessionStorage.removeItem(DRAFT_KEY);
    } catch (e) { /* ignore */ }
  }

  // ---------------------------------------------------------------- draw the draft

  function render() {
    draft = EdgeLayout.apply(draft); // also rebuilds dots, minimap and rail buttons
    decorate();
    persist();
  }
  function changed() {
    draftIsDefault = false;
    render();
  }

  function decorate() {
    var c = cat();
    draft.pages.forEach(function (pg, i) {
      var sec = pageEl(i);
      freeAreas(pg).forEach(function (a) {
        sec.appendChild(freeSlot(a, a.cols, a.rows, function () { openPalette(i, { area: a }); }));
      });
      pg.widgets.forEach(function (w) {
        var node = EdgeLayout.nodeAt(i, w.id);
        if (node) overlay(node, c[w.id], w, pg);
      });
    });
    updateBar();
  }

  // empty parts of a page as tap areas: neighbouring columns with the same free cells form one area
  // (both rows free = full height, else the free half)
  function freeAreas(pg) {
    var occ = EdgeLayout.occupancy(pg.widgets);
    var areas = [];
    var cur = null;
    for (var col = 0; col <= COLS; col++) {
      var state = col === COLS ? 0 : (occ[0][col] ? 0 : 1) | (occ[1][col] ? 0 : 2);
      if (cur && cur.state === state) { cur.cols++; continue; }
      if (cur) areas.push(cur);
      cur = state ? { state: state, col: col, cols: 1, row: state === 2 ? 1 : 0, rows: state === 3 ? 2 : 1 } : null;
    }
    return areas;
  }

  function freeSlot(pos, cols, rows, onTap) {
    var f = document.createElement("button");
    f.type = "button";
    f.className = "ed-free" + (rows === 1 ? " half" : "");
    f.innerHTML = '<span class="ed-free-ico">' + Icons.plus + '</span><span class="ed-free-text">Widget hinzufügen</span>';
    EdgeLayout.place(f, pos, cols, rows);
    f.addEventListener("click", onTap);
    return f;
  }

  // node: the element on this page (live panel or mirror); the page is looked up when tapped,
  // because the live panel moves between pages
  function overlay(node, m, w, pg) {
    var ov = node.querySelector(":scope > .ed-ov");
    if (!ov) {
      ov = document.createElement("div");
      ov.className = "ed-ov";
      ov.innerHTML =
        '<button type="button" class="ed-x" data-ed="remove" aria-label="Entfernen">' + Icons.close + "</button>" +
        '<div class="ed-name"><span class="ed-name-ico">' + (Icons[m.icon] || Icons.grid) + "</span><span></span></div>" +
        '<div class="ed-hint"><span class="ed-hint-ico">' + Icons.grip + "</span>Ziehen zum Verschieben</div>" +
        '<div class="ed-size"></div><div class="ed-size-text"></div>';
      ov.querySelector(".ed-name span:last-child").textContent = m.title;
      var box = ov.querySelector(".ed-size");
      EdgeLayout.sizes(m.id).forEach(function (k) {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "ed-sz";
        b.setAttribute("data-ed", "size");
        b.setAttribute("data-size", k);
        b.setAttribute("aria-label", EdgeLayout.SIZE_NAMES[k]);
        b.textContent = k.toUpperCase();
        box.appendChild(b);
      });
      ov.addEventListener("click", function (ev) {
        ev.stopPropagation(); // never reach the widget's own buttons underneath
        var b = ev.target.closest("[data-ed]");
        if (!b || !editing) return;
        var p = pageOf(node);
        if (b.getAttribute("data-ed") === "remove") removeWidget(p, m.id);
        else setSize(p, m.id, b.getAttribute("data-size"));
      });
      ov.addEventListener("pointerdown", function (ev) { pointerDown(ev, m.id, node); });
      node.appendChild(ov);
    }
    Array.prototype.forEach.call(ov.querySelectorAll(".ed-sz"), function (b) {
      var k = b.getAttribute("data-size");
      b.classList.toggle("on", k === w.size);
      b.classList.toggle("dim", k !== w.size && !spotFor(pg.widgets, m.id, k, w));
    });
    var sz = m.sizes[w.size];
    ov.querySelector(".ed-size-text").textContent = EdgeLayout.SIZE_NAMES[w.size] + " · " + sz.cols + " Spalten, " + (sz.rows === 1 ? "halbe Höhe" : "volle Höhe");
  }

  function updateBar() {
    if (!editing) return;
    var i = pageIndex();
    var pg = draft.pages[i];
    $("edPageIco").innerHTML = Icons[pg.icon] || Icons.grid;
    $("edPageName").textContent = pg.name;
    $("edPagePos").textContent = "Seite " + (i + 1) + " von " + draft.pages.length;
    var u = used(pg);
    $("edCols").textContent = u + " / " + COLS * ROWS + " Felder belegt";
    $("edCols").classList.toggle("full", u >= COLS * ROWS);
  }

  // ---------------------------------------------------------------- widget actions

  function setSize(p, id, size) {
    var loc = find(p, id);
    if (!loc) return;
    var pg = draft.pages[loc.p];
    var m = cat()[id];
    var w = pg.widgets[loc.i];
    if (!m.sizes[size] || w.size === size) return;
    // keep the top-left corner if the new size fits there, otherwise move to the nearest free place
    var spot = spotFor(pg.widgets, id, size, w);
    if (!spot) { hint("Für „" + EdgeLayout.SIZE_NAMES[size] + "“ ist auf dieser Seite kein Platz. Mach zuerst ein anderes Widget kleiner."); return; }
    pg.widgets[loc.i] = EdgeLayout.entry(id, size, spot);
    changed();
  }

  function removeWidget(p, id) {
    var loc = find(p, id);
    if (!loc) return;
    draft.pages[loc.p].widgets.splice(loc.i, 1);
    changed();
    hint(cat()[id].title + " von dieser Seite entfernt. Über „Widget hinzufügen“ kommt es zurück.");
  }

  // size and place a new widget would get: its default size if it fits, else the biggest that fits.
  // With an area (a tapped free field) only places inside that area count, starting at its left end.
  function sizeFor(id, widgets, area) {
    var m = cat()[id];
    var list = EdgeLayout.sizes(id).slice();
    list.sort(function (a, b) { return (b === m.size) - (a === m.size) || "sml".indexOf(b) - "sml".indexOf(a); });
    for (var n = 0; n < list.length; n++) {
      var w = EdgeLayout.entry(id, list[n]);
      if (!area) {
        var any = EdgeLayout.nearestSpot(widgets, w, null, id);
        if (any) return { size: list[n], pos: any };
        continue;
      }
      var inside = EdgeLayout.freeSpots(widgets, w, id).filter(function (s) {
        return s.col >= area.col && s.col + w.cols <= area.col + area.cols && s.row >= area.row && s.row + w.rows <= area.row + area.rows;
      });
      if (inside.length) return { size: list[n], pos: inside[0] };
    }
    return null;
  }

  var paletteOpts = {};
  function openPalette(i, opts) {
    paletteFor = i;
    paletteOpts = opts || {};
    var pg = draft.pages[i];
    var placed = {}; // only this page counts: the same widget may also be on other pages
    pg.widgets.forEach(function (w) { placed[w.id] = true; });
    $("edPalTitle").textContent = "Widget hinzufügen – " + pg.name + (paletteOpts.area && paletteOpts.area.rows === 1 ? " (halbe Höhe)" : "");
    var list = $("edPalList");
    list.textContent = "";
    var c = cat();
    var any = false;
    EdgeLayout.order().forEach(function (id) {
      if (placed[id]) return;
      any = true;
      var m = c[id];
      var fit = sizeFor(id, pg.widgets, paletteOpts.area);
      var size = fit && fit.size;
      var b = document.createElement("button");
      b.type = "button";
      b.className = "ed-pal-item" + (size ? "" : " dim");
      b.innerHTML = '<span class="ed-pal-ico"></span><span class="ed-pal-text"><b></b><span></span></span>';
      b.querySelector(".ed-pal-ico").innerHTML = Icons[m.icon] || Icons.grid;
      b.querySelector("b").textContent = m.title;
      b.querySelector(".ed-pal-text span").textContent = size
        ? EdgeLayout.sizes(id).map(function (k) { return k.toUpperCase(); }).join(" · ") + " – kommt als „" + EdgeLayout.SIZE_NAMES[size] + "“"
        : "Kein Platz hier";
      b.addEventListener("click", function () { addWidget(id); });
      list.appendChild(b);
    });
    if (!any) {
      var e = document.createElement("div");
      e.className = "ed-pal-empty";
      e.textContent = "Alle Widgets sind schon auf dieser Seite.";
      list.appendChild(e);
    }
    show($("edPalette"), true);
  }

  function addWidget(id) {
    var pg = draft.pages[paletteFor];
    var fit = sizeFor(id, pg.widgets, paletteOpts.area);
    if (!fit) { hint("Zu wenig Platz für " + cat()[id].title + " an dieser Stelle."); return; }
    pg.widgets.push(EdgeLayout.entry(id, fit.size, fit.pos));
    show($("edPalette"), false);
    changed();
  }

  // ---------------------------------------------------------------- page actions

  function addPage() {
    if (draft.pages.length >= MAX_PAGES) { hint("Mehr als " + MAX_PAGES + " Seiten passen nicht in die Leiste."); return; }
    var i = pageIndex() + 1;
    var n = draft.pages.length + 1;
    var name = "Seite " + n;
    var taken = {};
    draft.pages.forEach(function (p) { taken[p.name] = true; });
    while (taken[name]) name = "Seite " + ++n;
    draft.pages.splice(i, 0, { id: "seite-" + Date.now().toString(36), name: name, icon: "grid", widgets: [] });
    changed();
    EdgePager.goTo(i, true);
  }

  function openPageSheet() {
    var i = pageIndex();
    var pg = draft.pages[i];
    $("edPsName").value = pg.name;
    var box = $("edPsIcons");
    box.textContent = "";
    PAGE_ICONS.forEach(function (name) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "ed-ps-icon" + (name === pg.icon ? " on" : "");
      b.setAttribute("data-icon-name", name);
      b.innerHTML = Icons[name];
      box.appendChild(b);
    });
    disarm("delete");
    show($("edPageSheet"), true);
  }

  function closePageSheet() {
    if ($("edPageSheet").hasAttribute("hidden")) return;
    var pg = draft.pages[pageIndex()];
    var name = $("edPsName").value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 40);
    if (name && name !== pg.name) { pg.name = name; changed(); }
    $("edPsName").blur();
    show($("edPageSheet"), false);
  }

  function movePage(dir) {
    var i = pageIndex();
    var j = i + dir;
    if (j < 0 || j >= draft.pages.length) { hint(dir < 0 ? "Das ist schon die erste Seite." : "Das ist schon die letzte Seite."); return; }
    var p = draft.pages.splice(i, 1)[0];
    draft.pages.splice(j, 0, p);
    changed();
    EdgePager.goTo(j, false);
    updateBar();
  }

  function deletePage() {
    if (draft.pages.length <= 1) { hint("Die letzte Seite kann nicht gelöscht werden."); return; }
    if (!armed("delete", $("edPsDeleteText"), "Wirklich löschen?")) return;
    var i = pageIndex();
    var gone = draft.pages.splice(i, 1)[0];
    show($("edPageSheet"), false);
    changed();
    EdgePager.goTo(Math.max(0, i - 1), false);
    updateBar();
    if (gone.widgets.length) hint("Seite gelöscht. Ihre Widgets findest du unter „Widget hinzufügen“.");
  }

  // two-step buttons: the first tap arms (label changes), a second tap within 4 s confirms
  var armedLabels = { delete: "Seite löschen", reset: "Standard" };
  function armed(key, labelEl, question) {
    if (confirmTimers[key]) { disarm(key); return true; }
    labelEl.textContent = question;
    labelEl.closest("button").classList.add("armed");
    confirmTimers[key] = setTimeout(function () { disarm(key); }, 4000);
    return false;
  }
  function disarm(key) {
    clearTimeout(confirmTimers[key]);
    confirmTimers[key] = null;
    var el = key === "delete" ? $("edPsDeleteText") : $("edReset");
    el.textContent = armedLabels[key];
    el.closest("button").classList.remove("armed");
  }

  // ---------------------------------------------------------------- enter / leave

  function enter(layout, isDefault) {
    if (editing) return;
    editing = true;
    EdgeLayout.hold(true);
    draft = layout || EdgeLayout.current();
    draftIsDefault = Boolean(isDefault);
    document.body.classList.add("editing");
    show($("edBar"), true);
    $("railEdit").classList.add("on");
    render();
  }

  function leave() {
    cancelDrag();
    editing = false;
    draft = null;
    EdgeLayout.hold(false);
    document.body.classList.remove("editing");
    show($("edBar"), false);
    show($("edPalette"), false);
    show($("edPageSheet"), false);
    $("railEdit").classList.remove("on");
    disarm("reset");
    disarm("delete");
    EdgeLayout.apply(EdgeLayout.saved()); // also removes the "+" areas
    persist();
  }

  function done() {
    if (saving) return;
    closePageSheet();
    saving = true;
    $("edDone").disabled = true;
    var action = draftIsDefault ? "reset" : "save";
    EdgeDeck.cmd("layout", action, { layout: draft })
      .then(function (r) {
        EdgeLayout.onServer(r.layout);
        leave();
        hint(action === "reset" ? "Standard-Layout wiederhergestellt." : "Layout gespeichert.");
      })
      .catch(function () { /* cmd already showed the error; stay in the editor */ })
      .then(function () {
        saving = false;
        $("edDone").disabled = false;
      });
  }

  // ---------------------------------------------------------------- dragging (touch, pen and mouse)

  function pointerDown(ev, id, node) {
    if (!editing || drag || (ev.pointerType === "mouse" && ev.button !== 0)) return;
    if (ev.target.closest("button")) return; // −, +, × handle their own taps
    drag = { id: id, node: node, pointerId: ev.pointerId, x0: ev.clientX, y0: ev.clientY, x: ev.clientX, active: false, zone: 0, flip: null, settle: null };
    // keep getting the mouse even if it is released outside the Edge window (main monitor next to it)
    try { ev.currentTarget.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
    window.addEventListener("pointermove", pointerMove);
    window.addEventListener("pointerup", pointerUp);
    window.addEventListener("pointercancel", pointerCancel);
  }

  function startDrag() {
    var loc = find(pageOf(drag.node), drag.id);
    if (!loc) { cancelDrag(); return; }
    var el = drag.node; // the element on this page (live panel or mirror)
    var r = el.getBoundingClientRect();
    drag.active = true;
    drag.el = el;
    drag.from = loc.p;
    var w0 = draft.pages[loc.p].widgets[loc.i];
    drag.size = w0.size;
    drag.target = null;
    drag.dx = drag.x0 - r.left;
    drag.dy = drag.y0 - r.top;
    drag.slot = document.createElement("div");
    drag.slot.className = "ed-slot";
    el.parentNode.appendChild(drag.slot);
    el.style.width = r.width + "px";
    el.style.height = r.height + "px";
    el.style.left = r.left + "px";
    el.style.top = r.top + "px";
    el.classList.add("ed-dragging");
    document.body.classList.add("ed-drag-active");
    arrange(loc.p, { col: w0.col, row: w0.row }, drag.size);
  }

  function pointerMove(ev) {
    if (!drag || ev.pointerId !== drag.pointerId) return;
    drag.x = ev.clientX;
    drag.y = ev.clientY;
    if (!drag.active) {
      if (Math.abs(ev.clientX - drag.x0) + Math.abs(ev.clientY - drag.y0) < 12) return;
      startDrag();
      if (!drag) return;
    }
    ev.preventDefault();
    drag.el.style.left = ev.clientX - drag.dx + "px";
    drag.el.style.top = ev.clientY - drag.dy + "px";
    edgeFlip(ev.clientX);
    placeSlot(ev.clientX, ev.clientY);
  }

  function edgeFlip(x) {
    var r = $("pager").getBoundingClientRect();
    var zone = x < r.left + EDGE_ZONE ? -1 : x > r.right - EDGE_ZONE ? 1 : 0;
    if (zone === drag.zone) return;
    drag.zone = zone;
    clearTimeout(drag.flip);
    if (zone) drag.flip = setTimeout(flipStep, 600);
  }
  function flipStep() {
    if (!drag || !drag.zone) return;
    var t = EdgePager.current() + drag.zone;
    if (t >= 0 && t < draft.pages.length) {
      EdgePager.goTo(t, true);
      clearTimeout(drag.settle);
      drag.settle = setTimeout(function () { if (drag && drag.active) placeSlot(drag.x, drag.y); }, 450);
    }
    drag.flip = setTimeout(flipStep, 1100);
  }

  // the other widgets of a page, without the one being dragged
  function others(p) {
    return draft.pages[p].widgets.filter(function (w) { return w.id !== drag.id; });
  }

  // show the slot (where the widget lands) on page p; the other widgets never move
  function arrange(p, pos, size) {
    var sec = pageEl(p);
    var m = cat()[drag.id];
    if (drag.slot.parentNode !== sec) sec.appendChild(drag.slot);
    EdgeLayout.place(drag.slot, pos, m.sizes[size].cols, m.sizes[size].rows);
    drag.target = { p: p, col: pos.col, row: pos.row, size: size };
  }

  // grid cell under the dragged widget's top-left corner (rounded to the closest cell)
  function cellAt(sec, left, top, cols, rows) {
    var r = sec.getBoundingClientRect();
    var cs = getComputedStyle(sec);
    var padL = parseFloat(cs.paddingLeft) || 0, padR = parseFloat(cs.paddingRight) || 0;
    var padT = parseFloat(cs.paddingTop) || 0, padB = parseFloat(cs.paddingBottom) || 0;
    var gapX = parseFloat(cs.columnGap) || 0, gapY = parseFloat(cs.rowGap) || 0;
    var cellW = (r.width - padL - padR - gapX * (COLS - 1)) / COLS;
    var cellH = (r.height - padT - padB - gapY * (ROWS - 1)) / ROWS;
    var col = Math.round((left - r.left - padL) / (cellW + gapX));
    var row = Math.round((top - r.top - padT) / (cellH + gapY));
    return { col: Math.max(0, Math.min(COLS - cols, col)), row: Math.max(0, Math.min(ROWS - rows, row)) };
  }

  function placeSlot(x, y) {
    var pi = pageIndex();
    var sec = pageEl(pi);
    if (!sec) return;
    var list = others(pi);
    var m = cat()[drag.id];
    // another page that already has this widget cannot take a second one
    drag.dup = pi !== drag.from && Boolean(find(pi, drag.id));
    // keep the size if there is room for it (here or nearby), otherwise try smaller ones
    var sizes = EdgeLayout.sizes(drag.id);
    var found = null;
    for (var k = sizes.indexOf(drag.size); k >= 0 && !found && !drag.dup; k--) {
      var s = m.sizes[sizes[k]];
      var cell = cellAt(sec, x - drag.dx, y - drag.dy, s.cols, s.rows);
      var spot = spotFor(list, drag.id, sizes[k], cell);
      if (spot) found = { pos: spot, size: sizes[k] };
    }
    EdgeLayout.pageElements().forEach(function (p) { p.classList.toggle("ed-full", p === sec && !found); });
    if (!found) return; // no room on this page: the slot stays where it was
    var t = drag.target;
    if (t && t.p === pi && t.col === found.pos.col && t.row === found.pos.row && t.size === found.size) return;
    arrange(pi, found.pos, found.size);
  }

  function pointerUp(ev) {
    if (!drag || ev.pointerId !== drag.pointerId) return;
    if (!drag.active) { endDrag(); return; } // a tap, not a drag
    var t = drag.target;
    var loc = find(drag.from, drag.id);
    var blocked = document.querySelector("#pager > .page.ed-full");
    var dup = drag.dup;
    var id = drag.id;
    endDrag();
    if (blocked) hint(dup ? cat()[id].title + " ist auf dieser Seite schon da." : "Auf dieser Seite ist kein Platz. Mach dort zuerst ein Widget kleiner.");
    if (!t || !loc) { render(); return; }
    draft.pages[loc.p].widgets.splice(loc.i, 1);
    draft.pages[t.p].widgets.push(EdgeLayout.entry(id, t.size, { col: t.col, row: t.row }));
    changed();
  }

  function endDrag() {
    if (!drag) return;
    clearTimeout(drag.flip);
    clearTimeout(drag.settle);
    if (drag.slot && drag.slot.parentNode) drag.slot.parentNode.removeChild(drag.slot);
    drag.slot = null;
    if (drag.el) {
      drag.el.classList.remove("ed-dragging");
      drag.el.style.width = drag.el.style.height = drag.el.style.left = drag.el.style.top = "";
    }
    EdgeLayout.pageElements().forEach(function (p) { p.classList.remove("ed-full"); });
    document.body.classList.remove("ed-drag-active");
    window.removeEventListener("pointermove", pointerMove);
    window.removeEventListener("pointerup", pointerUp);
    window.removeEventListener("pointercancel", pointerCancel);
    drag = null;
  }

  function pointerCancel(ev) {
    if (drag && ev.pointerId === drag.pointerId) cancelDrag();
  }

  function cancelDrag() {
    var wasActive = drag && drag.active;
    endDrag();
    if (wasActive && editing) render();
  }

  // ---------------------------------------------------------------- wiring

  document.addEventListener("DOMContentLoaded", function () {
    $("railEdit").addEventListener("click", function () {
      if (editing) hint("Mit „Fertig“ speichern oder mit „Abbrechen“ verwerfen.");
      else enter(null, false);
    });

    $("edBar").addEventListener("click", function (ev) {
      var b = ev.target.closest("[data-edb]");
      if (!b || !editing || saving) return;
      var a = b.getAttribute("data-edb");
      if (a === "page") openPageSheet();
      else if (a === "widget") openPalette(pageIndex(), {});
      else if (a === "addPage") addPage();
      else if (a === "cancel") leave();
      else if (a === "done") done();
      else if (a === "reset" && armed("reset", $("edReset"), "Wirklich zurücksetzen?")) {
        draft = EdgeLayout.defaults();
        draftIsDefault = true;
        render();
        hint("Standard-Layout geladen. „Fertig“ speichert es.");
      }
    });

    $("edPalette").addEventListener("click", function (ev) {
      if (ev.target.id === "edPalette" || ev.target.closest('[data-edp="close"]')) show($("edPalette"), false);
    });

    $("edPageSheet").addEventListener("click", function (ev) {
      if (ev.target.id === "edPageSheet") { closePageSheet(); return; }
      var ic = ev.target.closest("[data-icon-name]");
      if (ic) {
        draft.pages[pageIndex()].icon = ic.getAttribute("data-icon-name");
        Array.prototype.forEach.call($("edPsIcons").children, function (b) { b.classList.toggle("on", b === ic); });
        changed();
        return;
      }
      var b = ev.target.closest("[data-eds]");
      if (!b) return;
      var a = b.getAttribute("data-eds");
      if (a === "close") closePageSheet();
      else if (a === "left") movePage(-1);
      else if (a === "right") movePage(1);
      else if (a === "delete") deletePage();
    });
    $("edPsName").addEventListener("keydown", function (ev) { if (ev.key === "Enter") closePageSheet(); });

    window.addEventListener("edgedeck:page", function () { if (editing) updateBar(); });

    // unsaved draft from before a reload (live update while editing)
    var stored = null;
    try { stored = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || "null"); } catch (e) { stored = null; }
    if (stored && stored.layout) enter(EdgeLayout.sanitize(stored.layout), stored.isDefault);
  });

  window.EdgeEditor = { isEditing: function () { return editing; } };
})();
