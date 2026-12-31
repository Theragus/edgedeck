/* Rechte Leiste: Seiten-Knöpfe (antippen = Seite wechseln) und Ausschalter mit Bestätigung + 10-s-Countdown. */
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var countTimer = null;

  function show(id, on) { if (on) $(id).removeAttribute("hidden"); else $(id).setAttribute("hidden", "hidden"); }

  function buildPages() {
    var box = $("railPages");
    box.textContent = "";
    var pages = document.querySelectorAll("#pager > .page");
    Array.prototype.forEach.call(pages, function (page, i) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "rail-page";
      b.setAttribute("aria-label", page.getAttribute("data-name") || "Seite " + (i + 1));
      b.innerHTML = Icons[page.getAttribute("data-page-icon")] || Icons.list;
      b.addEventListener("click", function () { EdgePager.goTo(i, true); });
      box.appendChild(b);
    });
    mark(EdgePager.current());
  }

  function mark(i) {
    var btns = $("railPages").children;
    for (var k = 0; k < btns.length; k++) {
      btns[k].classList.toggle("active", k === i);
      btns[k].setAttribute("aria-current", k === i ? "page" : "false");
    }
  }

  function running(at, kind) {
    clearInterval(countTimer);
    if (!at) { show("pwSheet", false); return; }
    $("pwRunTitle").textContent = kind === "restart" ? "PC wird neu gestartet" : "PC wird heruntergefahren";
    show("pwSheet", true);
    show("pwAsk", false);
    show("pwRunning", true);
    var tick = function () {
      var left = at - Date.now();
      if (left < -20000) { running(null); return; } // still here 20 s later: Windows did not shut down
      $("pwCount").textContent = Math.max(0, Math.ceil(left / 1000));
    };
    tick();
    countTimer = setInterval(tick, 250);
  }

  document.addEventListener("DOMContentLoaded", function () {
    buildPages();
    window.addEventListener("edgedeck:layout", buildPages);
    window.addEventListener("edgedeck:page", function (ev) { mark(ev.detail); });
    window.addEventListener("edgedeck:shutdown", function (ev) { running(ev.detail && ev.detail.at, ev.detail && ev.detail.kind); });

    $("railPower").addEventListener("click", function () {
      show("pwAsk", true);
      show("pwRunning", false);
      show("pwSheet", true);
    });
    $("pwSheet").addEventListener("click", function (ev) {
      var t = ev.target;
      if (t.id === "pwSheet" && $("pwRunning").hasAttribute("hidden")) { show("pwSheet", false); return; }
      var a = t.closest("[data-pw]");
      if (!a) return;
      var what = a.getAttribute("data-pw");
      if (what === "close") show("pwSheet", false);
      if (what === "confirm" || what === "restart") {
        a.disabled = true;
        EdgeDeck.cmd("system", what === "restart" ? "restart" : "shutdown", { confirm: true })
          .then(function (r) { running(r.at, r.kind); })
          .catch(function () { show("pwSheet", false); })
          .then(function () { a.disabled = false; });
      }
      if (what === "abort") {
        EdgeDeck.cmd("system", "cancelShutdown").then(function () {
          running(null);
          EdgeDeck.toast("System", "Herunterfahren abgebrochen.", false, null, 4);
        }).catch(function () {});
      }
    });
  });
})();
