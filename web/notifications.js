/* Benachrichtigungen:
 * - Toasts oben rechts: farbige Kante + Quelle, Bild, X zum Schließen, Countdown-Leiste unten.
 *   Finger drauf halten pausiert den Countdown. Höchstens 3 sichtbar, neueste oben, der Rest wartet.
 *   Antippen löst die Aktion aus (z. B. Discord-Kanal öffnen), seitlich wischen schließt.
 * - Glocke oben in der rechten Leiste: Zähler ungelesener Meldungen, Liste, An/Aus je Quelle.
 *   In der Liste: seitlich wischen entfernt eine Meldung; Gelesen/Entfernen/Leeren sind animiert. */
window.Notifier = (function () {
  var SOURCES = {
    discord: { label: "Discord", color: "#5865f2", icon: "chat", app: "discord", seconds: 15 },
    claude: { label: "Claude", color: "#d97757", icon: "spark", app: "claude", seconds: 30 },
    steam: { label: "Steam", color: "#66c0f4", icon: "download", app: "steam", seconds: 15 },
    timer: { label: "Timer", color: "#f0b232", icon: "timer", app: null, seconds: 30 },
    winnotify: { label: "Windows", color: "#4cc2ff", icon: "bell", app: "windows", seconds: 15 },
    system: { label: "EdgeDeck", color: "#80848e", icon: "spark", seconds: 5 }
  };
  var MAX_VISIBLE = 3;
  var list = [];
  var muted = {};
  var queue = [];
  var visible = [];
  var rows = {}; // notification id -> row element in the open list
  var A = null;
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var $ = function (id) { return document.getElementById(id); };

  // colours for well-known Windows apps (otherwise the source colour)
  var APP_COLORS = [
    [/^claude/i, "#d97757"], [/whatsapp/i, "#25d366"], [/proton/i, "#8b5cf6"], [/smartphone|phone link/i, "#4cc2ff"],
    [/outlook|mail/i, "#0f6cbd"], [/teams/i, "#7b83eb"], [/steam/i, "#66c0f4"], [/telegram/i, "#2aabee"], [/signal/i, "#3a76f0"]
  ];
  function src(n) {
    var s = SOURCES[n.source] || SOURCES.system;
    if (n.app) {
      for (var i = 0; i < APP_COLORS.length; i++) {
        if (APP_COLORS[i][0].test(n.app)) return { label: s.label, color: APP_COLORS[i][1], icon: s.icon, app: s.app, seconds: s.seconds };
      }
    }
    return s;
  }
  // when the title only repeats the app name, show the message text as title
  function texts(n) {
    if (n.app && n.body && String(n.title).trim().toLowerCase() === String(n.app).trim().toLowerCase()) return { title: n.body, body: "" };
    return { title: n.title, body: n.body || "" };
  }

  // ---------------------------------------------------------------- toasts

  function show(n, opts) {
    opts = opts || {};
    queue.push({ n: n, seconds: opts.seconds || src(n).seconds, transient: Boolean(opts.transient) });
    pump();
  }

  function pump() {
    while (visible.length < MAX_VISIBLE && queue.length) {
      var q = queue.shift();
      visible.push(render(q));
    }
  }

  function render(q) {
    var n = q.n, s = src(n);
    var box = $("toasts");
    var t = document.createElement("div");
    t.className = "toast";
    t.style.setProperty("--tc", s.color);
    t.style.setProperty("--toast-duration", q.seconds + "s");

    var media = document.createElement("div");
    media.className = "toast-media";
    picture(media, [n.icon, appIconUrl(s)], s.icon);
    if (media.classList.contains("glyph")) media.classList.add("ico");

    var tx = document.createElement("div");
    tx.className = "toast-text";
    var k = document.createElement("div");
    k.className = "toast-kind";
    var dot = document.createElement("span");
    dot.className = "toast-dot";
    k.appendChild(dot);
    k.appendChild(document.createTextNode(n.app || s.label));
    var tt = texts(n);
    var h = document.createElement("div");
    h.className = "toast-title";
    h.textContent = tt.title;
    var p = document.createElement("div");
    p.className = "toast-body";
    p.textContent = tt.body;
    tx.appendChild(k);
    tx.appendChild(h);
    if (tt.body) tx.appendChild(p);

    var x = document.createElement("button");
    x.type = "button";
    x.className = "toast-close";
    x.setAttribute("aria-label", "Schließen");
    x.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';

    var bar = document.createElement("div");
    bar.className = "toast-countdown";

    t.appendChild(media);
    t.appendChild(tx);
    t.appendChild(x);
    t.appendChild(bar);
    box.insertBefore(t, box.firstChild);

    var entry = { el: t, n: n, transient: q.transient };
    var gone = false;
    var finish = function () {
      t.remove();
      visible = visible.filter(function (v) { return v !== entry; });
      pump();
    };
    var leave = function () {
      if (gone) return;
      gone = true;
      t.classList.add("out");
      setTimeout(finish, 300);
    };
    swipeable(t, function (dir) {
      if (gone) return;
      gone = true;
      if (!q.transient) markRead(n.id);
      slideOut(t, dir, 0, finish);
    });
    bar.addEventListener("animationend", leave);
    // Finger drauf = Pause (wie Hover mit der Maus)
    t.addEventListener("pointerdown", function () { t.classList.add("paused"); });
    ["pointerup", "pointercancel", "pointerleave"].forEach(function (e) {
      t.addEventListener(e, function () { t.classList.remove("paused"); });
    });
    x.addEventListener("click", function (ev) {
      ev.stopPropagation();
      if (!q.transient) markRead(n.id);
      leave();
    });
    t.addEventListener("click", function () {
      if (!q.transient) { markRead(n.id); act(n); }
      leave();
    });
    return entry;
  }

  // ---------------------------------------------------------------- actions / state

  function act(n) {
    var a = n.action;
    if (!a) return;
    if (a.ui) {
      window.dispatchEvent(new CustomEvent("edgedeck:ui", { detail: a }));
      return;
    }
    if (a.action) A.cmd(n.source, a.action, a.params || {}).catch(function () {});
  }

  function markRead(id) {
    list.forEach(function (n) { if (n.id === id) n.read = true; });
    if (rows[id]) rows[id].classList.remove("unread");
    renderBell();
    if (A && id) A.cmd("notify", "markRead", { id: id }).catch(function () {});
  }

  function setList(l, m) {
    list = l || [];
    if (m) muted = m;
    renderBell();
    if (isOpen()) { renderSwitches(); renderList(true); }
  }

  function add(n) {
    list.unshift(n);
    list = list.slice(0, 50);
    renderBell(true);
    if (isOpen()) renderList(true);
    show(n);
  }

  // ---------------------------------------------------------------- bell + list

  // widgets (e.g. the phone) show the newest notification of an app
  function changedList() { window.dispatchEvent(new CustomEvent("edgedeck:notifications")); }
  function latest(test) {
    for (var i = 0; i < list.length; i++) if (test(list[i])) return list[i];
    return null;
  }
  // all notifications that pass test, newest first
  function matching(test) { return list.filter(test); }

  var lastUnread = 0;
  function renderBell(ring) {
    var unread = list.filter(function (n) { return !n.read; }).length;
    var b = $("ntBell");
    var c = $("ntCount");
    b.classList.toggle("has", unread > 0);
    c.textContent = unread > 99 ? "99+" : String(unread);
    c.hidden = unread === 0;
    var chip = $("ntChip");
    if (chip) { chip.textContent = String(unread); chip.hidden = unread === 0; }
    if (!reduced && unread !== lastUnread) restartAnim(c, "bump");
    if (!reduced && ring) restartAnim(b, "ring");
    lastUnread = unread;
    changedList();
  }
  function restartAnim(el, cls) {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }

  // ---------------------------------------------------------------- motion helpers

  // horizontal swipe (touch, pen, mouse) to dismiss; vertical scrolling stays native (touch-action: pan-y)
  function swipeable(el, onDismiss) {
    var s = null;
    el.addEventListener("pointerdown", function (ev) {
      if (ev.pointerType === "mouse" && ev.button !== 0) return;
      s = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, dx: 0, on: false };
    });
    el.addEventListener("pointermove", function (ev) {
      if (!s || ev.pointerId !== s.id) return;
      var dx = ev.clientX - s.x;
      var dy = ev.clientY - s.y;
      if (!s.on) {
        if (Math.abs(dx) < 14 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
        s.on = true;
        el.classList.add("swiping");
        try { el.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
      }
      s.dx = dx;
      el.style.transform = "translateX(" + dx + "px)";
      el.style.opacity = String(Math.max(0.15, 1 - Math.abs(dx) / Math.max(1, el.offsetWidth)));
    });
    function end(ev, cancelled) {
      if (!s || ev.pointerId !== s.id) return;
      var was = s;
      s = null;
      if (!was.on) return;
      el.classList.remove("swiping");
      // the click that follows the pointerup must not trigger the notification's action
      el.setAttribute("data-swiped", "1");
      setTimeout(function () { el.removeAttribute("data-swiped"); }, 0);
      if (!cancelled && Math.abs(was.dx) > el.offsetWidth * 0.28) onDismiss(was.dx > 0 ? 1 : -1);
      else springBack(el);
    }
    el.addEventListener("pointerup", function (ev) { end(ev, false); });
    el.addEventListener("pointercancel", function (ev) { end(ev, true); });
    el.addEventListener("click", function (ev) {
      if (el.hasAttribute("data-swiped")) { ev.stopImmediatePropagation(); ev.preventDefault(); }
    }, true);
  }

  function springBack(el) {
    el.style.transition = "transform 220ms cubic-bezier(.2,.9,.3,1.2), opacity 220ms ease";
    el.style.transform = "";
    el.style.opacity = "";
    setTimeout(function () { el.style.transition = ""; }, 240);
  }

  // slide out sideways, then close the gap
  function slideOut(el, dir, delay, done) {
    el.classList.remove("enter"); // a running arrival animation would hold the row in place
    el.style.animation = "none";
    el.classList.add("leaving");
    if (reduced) { el.remove(); if (done) done(); return; }
    el.style.transition = "transform 240ms cubic-bezier(.4,0,.2,1) " + delay + "ms, opacity 240ms ease " + delay + "ms";
    el.style.transform = "translateX(" + dir * 110 + "%)";
    el.style.opacity = "0";
    setTimeout(function () { collapse(el, done); }, delay + 230);
  }
  function collapse(el, done) {
    el.style.height = el.offsetHeight + "px";
    el.style.overflow = "hidden";
    void el.offsetHeight;
    el.style.transition = "height 200ms ease, margin 200ms ease, padding 200ms ease";
    el.style.height = "0px";
    el.style.marginTop = el.style.marginBottom = "0px";
    el.style.paddingTop = el.style.paddingBottom = "0px";
    setTimeout(function () { el.remove(); if (done) done(); }, 210);
  }

  // ---------------------------------------------------------------- list (keyed: only changed rows move)

  // short age for the right edge of a row: "jetzt", "5 Min.", "2 Std.", "3 Tg."
  function shortAge(ts) {
    var m = Math.floor((Date.now() - ts) / 60000);
    if (m < 1) return "jetzt";
    if (m < 60) return m + " Min.";
    if (m < 1440) return Math.floor(m / 60) + " Std.";
    return Math.floor(m / 1440) + " Tg.";
  }

  // fill a box with a picture; if it fails, try the next one, finally the symbol
  function picture(box, urls, glyphName) {
    var list = urls.filter(Boolean);
    var next = function () {
      box.textContent = "";
      var url = list.shift();
      if (!url) { box.innerHTML = Icons[glyphName] || ""; box.classList.add("glyph"); return; }
      var img = document.createElement("img");
      img.alt = "";
      img.onerror = next;
      img.src = url;
      box.appendChild(img);
    };
    next();
    return box;
  }
  function appIconUrl(s) { return s.app ? "/app-icon/" + s.app : null; }

  // app icon: the notification's own picture (Windows app logo, Discord avatar), else the installed app's icon
  function appIcon(n, s) {
    var box = document.createElement("span");
    box.className = "nt-app";
    return picture(box, [n.icon, appIconUrl(s)], s.icon);
  }

  function makeRow(n) {
    var s = src(n);
    var b = document.createElement("button");
    b.type = "button";
    b.className = "nt-item";
    b.style.setProperty("--tc", s.color);
    b.setAttribute("data-id", n.id);
    b.setAttribute("aria-label", n.app || s.label);
    var tt = texts(n);
    var text = document.createElement("span");
    text.className = "nt-text";
    var h = document.createElement("span");
    h.className = "nt-title";
    h.textContent = tt.title;
    text.appendChild(h);
    if (tt.body) {
      var p = document.createElement("span");
      p.className = "nt-body";
      p.textContent = tt.body;
      text.appendChild(p);
    }
    var side = document.createElement("span");
    side.className = "nt-side";
    var age = document.createElement("span");
    age.className = "nt-age";
    var dot = document.createElement("span");
    dot.className = "nt-dot";
    side.appendChild(age);
    side.appendChild(dot);
    b.appendChild(appIcon(n, s));
    b.appendChild(text);
    b.appendChild(side);
    swipeable(b, function (dir) { removeOne(n.id, dir); });
    return b;
  }

  // animate: rows that are new get the arrival animation (only while the list is open)
  function renderList(animate) {
    var box = $("ntList");
    var ids = {};
    list.forEach(function (n) { ids[n.id] = true; });
    Object.keys(rows).forEach(function (id) {
      if (ids[id]) return;
      var el = rows[id];
      delete rows[id];
      slideOut(el, 1, 0);
    });
    var prev = null;
    list.forEach(function (n, i) {
      var el = rows[n.id];
      if (!el) {
        el = makeRow(n);
        rows[n.id] = el;
        if (animate && !reduced) {
          el.addEventListener("animationend", function () { this.classList.remove("enter"); this.style.animationDelay = ""; }, { once: true });
          el.classList.add("enter");
          el.style.animationDelay = (animate === "stagger" ? Math.min(i, 10) * 28 : 0) + "ms";
        }
      }
      el.classList.toggle("unread", !n.read);
      el.querySelector(".nt-age").textContent = shortAge(n.time);
      var want = prev ? prev.nextSibling : box.firstChild;
      while (want && want.classList && want.classList.contains("leaving")) want = want.nextSibling;
      if (want !== el) box.insertBefore(el, want);
      prev = el;
    });
    var empty = $("ntEmpty");
    if (!list.length && !empty) {
      empty = document.createElement("div");
      empty.id = "ntEmpty";
      empty.className = "nt-empty";
      empty.innerHTML = '<span class="nt-empty-ico">' + (Icons.bell || "") + "</span><span>Keine Benachrichtigungen</span>";
      box.appendChild(empty);
    } else if (list.length && empty) empty.remove();
  }

  function renderSwitches() {
    var sw = $("ntSwitches");
    sw.textContent = "";
    ["discord", "claude", "steam", "winnotify"].forEach(function (key) {
      var s = SOURCES[key];
      var on = !muted[key];
      var b = document.createElement("button");
      b.type = "button";
      b.className = "nt-switch" + (on ? " on" : "");
      b.style.setProperty("--tc", s.color);
      b.setAttribute("data-source", key);
      b.setAttribute("aria-label", s.label + (on ? " an" : " aus"));
      b.setAttribute("aria-pressed", on ? "true" : "false");
      picture(b, [appIconUrl(s)], s.icon);
      sw.appendChild(b);
    });
  }

  function isOpen() { return !$("ntSheet").hasAttribute("hidden") && !$("ntSheet").classList.contains("closing"); }

  function openSheet() {
    $("ntList").textContent = "";
    rows = {};
    renderSwitches();
    renderList("stagger");
    var sh = $("ntSheet");
    sh.classList.remove("closing");
    A.show(sh, true);
  }
  function closeSheet(then) {
    var sh = $("ntSheet");
    if (sh.hasAttribute("hidden")) { if (then) then(); return; }
    if (reduced) { A.show(sh, false); if (then) then(); return; }
    sh.classList.add("closing");
    setTimeout(function () {
      sh.classList.remove("closing");
      A.show(sh, false);
      if (then) then();
    }, 170);
  }

  // ---------------------------------------------------------------- list actions (animate first, then tell the server)

  function removeOne(id, dir) {
    var el = rows[id];
    delete rows[id];
    list = list.filter(function (n) { return n.id !== id; });
    if (el) slideOut(el, dir || 1, 0);
    renderBell();
    renderList(false);
    A.cmd("notify", "remove", { id: id }).catch(function () {});
  }

  function clearAll() {
    var els = list.map(function (n) { return rows[n.id]; }).filter(Boolean);
    rows = {};
    list = [];
    els.forEach(function (el, i) { slideOut(el, 1, Math.min(i, 12) * 35); });
    renderBell();
    setTimeout(function () { renderList(false); }, Math.min(els.length, 12) * 35 + 450);
    A.cmd("notify", "clear").catch(function () {});
  }

  function readAll() {
    var i = 0;
    list.forEach(function (n) {
      var el = rows[n.id];
      if (!n.read && el) {
        el.style.transitionDelay = Math.min(i++, 12) * 40 + "ms";
        el.classList.remove("unread");
        (function (row) { setTimeout(function () { row.style.transitionDelay = ""; }, 900); })(el);
      }
      n.read = true;
    });
    renderBell();
    A.cmd("notify", "markAllRead").catch(function () {});
  }

  function init(api) {
    A = api;
    $("ntBell").addEventListener("click", openSheet);
    $("ntSheet").addEventListener("click", function (ev) {
      var t = ev.target;
      if (t.id === "ntSheet" || t.closest("[data-nt='close']")) { closeSheet(); return; }
      if (t.closest("[data-nt='readAll']")) { readAll(); return; }
      if (t.closest("[data-nt='clear']")) { clearAll(); return; }
      var sw = t.closest(".nt-switch");
      if (sw) {
        var key = sw.getAttribute("data-source");
        A.cmd("notify", "setMuted", { source: key, muted: !muted[key] }).catch(function () {});
        return;
      }
      var item = t.closest(".nt-item");
      if (item) {
        var n = list.filter(function (x) { return x.id === item.getAttribute("data-id"); })[0];
        if (n) {
          markRead(n.id);
          setTimeout(function () { closeSheet(function () { act(n); }); }, reduced ? 0 : 160);
        }
      }
    });
    renderBell();
  }

  return { init: init, show: show, add: add, setList: setList, latest: latest, matching: matching };
})();
