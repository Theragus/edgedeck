/* Timer: −/+ stellt die Minuten ein (Standard 10), Start/Pause/Weiter, +1 Minute, Abbrechen.
 * Die letzten 3 Zeiten stehen als Knöpfe bereit. Der Server zählt (übersteht Neuladen) und meldet
 * das Ende als EdgeDeck- und Windows-Benachrichtigung mit Windows-Alarmton. */
(function () {
  var A;
  var s = null;
  var setMs = 10 * 60000; // local copy so −/+ react instantly
  var setTimer = null;
  var repeat = null;

  function fmt(ms) {
    var t = Math.max(0, Math.ceil(ms / 1000));
    var h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
    return (h ? h + ":" + String(m).padStart(2, "0") : String(m).padStart(2, "0")) + ":" + String(sec).padStart(2, "0");
  }
  function short(ms) {
    if (ms < 60000) return Math.round(ms / 1000) + " Sek.";
    var m = Math.round(ms / 60000);
    return m >= 60 ? (m % 60 ? Math.floor(m / 60) + " h " + (m % 60) : m / 60 + " h") : m + " Min.";
  }
  function mode() {
    if (!s) return "idle";
    if (s.done) return "done";
    if (s.endsAt) return "running";
    if (s.pausedLeft != null) return "paused";
    return "idle";
  }

  function render() {
    if (!s) return;
    var m = mode();
    var el = A.$("p-timer");
    ["idle", "running", "paused", "done"].forEach(function (k) { el.classList.toggle("tm-" + k, k === m); });
    var left = m === "running" ? s.endsAt - Date.now() : m === "paused" ? s.pausedLeft : m === "done" ? 0 : setMs;
    A.$("tmTime").textContent = m === "done" ? "Fertig" : fmt(left);
    var total = s.totalMs || setMs;
    A.$("tmFill").style.width = (m === "idle" ? 0 : Math.max(0, Math.min(100, 100 - (left / total) * 100))) + "%";
    A.$("tmSub").textContent = m === "running" ? "bis " + new Date(s.endsAt).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }) : m === "paused" ? "pausiert" : "";
    A.setIcon(A.$("tmGoIco"), m === "running" ? "pause" : m === "done" ? "check" : "play");
    A.$("tmGo").setAttribute("aria-label", m === "running" ? "Pause" : m === "paused" ? "Weiter" : m === "done" ? "OK" : "Start");
  }

  function renderRecent() {
    var box = A.$("tmRecent");
    box.textContent = "";
    ((s && s.recent) || []).forEach(function (ms) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "tm-chip";
      b.setAttribute("data-ms", String(ms));
      b.textContent = short(ms);
      box.appendChild(b);
    });
  }

  function step(delta) {
    setMs = Math.max(60000, Math.min(24 * 3600000, setMs + delta));
    render();
    clearTimeout(setTimer);
    setTimer = setTimeout(function () { setTimer = null; A.cmd("timer", "set", { ms: setMs }).catch(function () {}); }, 500);
  }

  function update(state) {
    s = state;
    if (s && s.setMs && !setTimer) setMs = s.setMs;
    render();
    renderRecent();
  }

  EdgeDeck.register("timer", {
    init: function (api) {
      A = api;
      var el = document.getElementById("p-timer");
      el.addEventListener("click", function (ev) {
        var chip = ev.target.closest(".tm-chip");
        if (chip) { setMs = Number(chip.getAttribute("data-ms")); A.cmd("timer", "start", { ms: setMs }).catch(function () {}); return; }
        var b = ev.target.closest("[data-tm]");
        if (!b) return;
        var a = b.getAttribute("data-tm");
        var m = mode();
        if (a === "go") {
          if (m === "running") A.cmd("timer", "pause").catch(function () {});
          else if (m === "paused") A.cmd("timer", "resume").catch(function () {});
          else if (m === "done") A.cmd("timer", "dismiss").catch(function () {});
          else A.cmd("timer", "start", { ms: setMs }).catch(function () {});
        } else if (a === "add") A.cmd("timer", "add", { ms: 60000 }).catch(function () {});
        else if (a === "cancel") A.cmd("timer", "cancel").catch(function () {});
      });
      // −/+ : tap = 1 minute, hold = keeps counting
      ["minus", "plus"].forEach(function (k) {
        var b = el.querySelector('[data-tm="' + k + '"]');
        var d = k === "plus" ? 60000 : -60000;
        b.addEventListener("pointerdown", function () {
          step(d);
          var n = 0;
          clearInterval(repeat);
          repeat = setInterval(function () { n++; if (n > 4) step(n > 20 ? d * 5 : d); }, 120);
        });
        ["pointerup", "pointerleave", "pointercancel"].forEach(function (e) { b.addEventListener(e, function () { clearInterval(repeat); }); });
      });
    },
    update: update,
    tick: render
  });
})();
