/* EdgeDeck core: server connection, module registry, clock, helpers. German UI. */
window.EdgeDeck = (function () {
  "use strict";
  var modules = {};
  var states = {};
  var ws = null;
  var nextId = 1;
  var pending = {};
  var retry = 1000;

  var $ = function (id) { return document.getElementById(id); };

  function register(id, mod) {
    modules[id] = mod;
    if (mod.init) mod.init(api);
    if (states[id] !== undefined && mod.update) mod.update(states[id]);
  }

  function connect() {
    ws = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/ws");
    ws.onopen = function () { retry = 1000; $("offline").setAttribute("hidden", "hidden"); };
    ws.onmessage = function (ev) {
      var msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      if (msg.type === "state") {
        states[msg.module] = msg.state;
        var m = modules[msg.module];
        if (m && m.update) { try { m.update(msg.state); } catch (e) { console.error(msg.module, e); } }
      } else if (msg.type === "event") {
        var mm = modules[msg.module];
        if (mm && mm.onEvent) mm.onEvent(msg.event, msg.data);
      } else if (msg.type === "result" && pending[msg.id]) {
        var p = pending[msg.id];
        delete pending[msg.id];
        if (msg.ok) p.resolve(msg.result); else p.reject(new Error(msg.error));
      } else if (msg.type === "notifications") {
        Notifier.setList(msg.list, msg.muted);
      } else if (msg.type === "notify") {
        Notifier.add(msg.notification);
      } else if (msg.type === "layout") {
        EdgeLayout.onServer(msg.layout);
      } else if (msg.type === "shutdown") {
        window.dispatchEvent(new CustomEvent("edgedeck:shutdown", { detail: { at: msg.at, kind: msg.kind || "shutdown" } }));
      } else if (msg.type === "reload") {
        location.reload();
      } else if (msg.type === "css") {
        document.querySelectorAll('link[rel="stylesheet"]').forEach(function (l) {
          l.href = l.href.replace(/\?.*$/, "") + "?v=" + Date.now();
        });
      }
    };
    ws.onclose = function () {
      $("offline").removeAttribute("hidden");
      Object.keys(pending).forEach(function (id) { pending[id].reject(new Error("Verbindung getrennt")); });
      pending = {};
      setTimeout(connect, retry);
      retry = Math.min(retry * 1.5, 8000);
    };
  }

  function cmd(module, action, params) {
    return new Promise(function (resolve, reject) {
      if (!ws || ws.readyState !== 1) { reject(new Error("Keine Verbindung zum Server")); return; }
      var id = nextId++;
      pending[id] = { resolve: resolve, reject: reject };
      ws.send(JSON.stringify({ type: "cmd", id: id, module: module, action: action, params: params || {} }));
      setTimeout(function () { if (pending[id]) { delete pending[id]; reject(new Error("Zeitüberschreitung")); } }, 15000);
    }).catch(function (err) {
      toast(module, err.message, true);
      throw err;
    });
  }

  // ---------------------------------------------------------------- helpers

  function setIcon(el, name) {
    if (el && el.getAttribute("data-cur") !== name) {
      el.innerHTML = Icons[name] || "";
      el.setAttribute("data-cur", name);
    }
  }
  function show(el, on) {
    if (typeof el === "string") el = $(el);
    if (!el) return;
    if (on) el.removeAttribute("hidden"); else el.setAttribute("hidden", "hidden");
  }
  function setImg(img, url) {
    if (!url) { img.style.visibility = "hidden"; img.removeAttribute("src"); return; }
    if (img.getAttribute("src") !== url) {
      img.style.visibility = "visible";
      img.onerror = function () { img.style.visibility = "hidden"; };
      img.setAttribute("src", url);
    }
  }
  function initials(name) {
    var parts = String(name || "?").trim().split(/\s+/);
    return ((parts[0] || "?")[0] + (parts[1] ? parts[1][0] : "")).toUpperCase();
  }
  var nf1 = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1, minimumFractionDigits: 1 });
  function bytes(n) {
    if (n == null) return "–";
    var u = ["B", "KB", "MB", "GB", "TB"];
    var i = 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return (i === 0 ? Math.round(n) : nf1.format(n)) + " " + u[i];
  }
  function duration(sec) {
    if (sec == null || !isFinite(sec)) return "–";
    sec = Math.max(0, Math.round(sec));
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    if (h) return h + " Std. " + m + " Min.";
    if (m) return m + " Min.";
    return s + " Sek.";
  }
  function clockTime(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    var mm = h ? String(m).padStart(2, "0") : String(m);
    return (h ? h + ":" : "") + mm + ":" + String(s).padStart(2, "0");
  }
  var rtf = new Intl.RelativeTimeFormat("de-DE", { numeric: "auto" });
  function ago(ts) {
    var d = (Date.now() - ts) / 1000;
    if (d < 45) return "gerade eben";
    if (d < 3600) return rtf.format(-Math.round(d / 60), "minute");
    if (d < 86400) return rtf.format(-Math.round(d / 3600), "hour");
    return rtf.format(-Math.round(d / 86400), "day");
  }

  // short system messages (errors, confirmations) use the same toast design, without the bell list
  function toast(title, body, isError, iconUrl, seconds) {
    Notifier.show({ source: "system", title: title, body: body || "", icon: iconUrl || null }, { transient: true, seconds: seconds || (isError ? 8 : 5) });
  }

  // ---------------------------------------------------------------- clock (local, no server needed)

  var dateFmt = new Intl.DateTimeFormat("de-DE", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  function isoWeek(d) {
    var t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    var day = t.getUTCDay() || 7;
    t.setUTCDate(t.getUTCDate() + 4 - day);
    var y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
    return Math.ceil(((t - y0) / 86400000 + 1) / 7);
  }
  function tick() {
    var now = new Date();
    $("clockHM").textContent = String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
    $("clockS").textContent = String(now.getSeconds()).padStart(2, "0");
    $("clockDate").textContent = dateFmt.format(now);
    $("clockSub").textContent = "KW " + isoWeek(now);
    Object.keys(modules).forEach(function (id) { if (modules[id].tick) modules[id].tick(now); });
  }

  var api = {
    $: $, cmd: cmd, setIcon: setIcon, show: show, setImg: setImg, initials: initials, bytes: bytes,
    duration: duration, clockTime: clockTime, ago: ago, toast: toast, state: function (id) { return states[id]; }
  };

  document.addEventListener("DOMContentLoaded", function () {
    document.querySelectorAll("[data-icon]").forEach(function (el) { setIcon(el, el.getAttribute("data-icon")); });
    Notifier.init(api);
    tick();
    setInterval(tick, 1000);
    connect();
  });

  api.register = register;
  return api;
})();
