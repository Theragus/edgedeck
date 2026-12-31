/* Smartphone: Name, Bluetooth-Verbindung, Akkustand (was Windows über das gekoppelte Handy weiß).
 * Antippen öffnet Smartphone-Link auf dem Hauptbildschirm. */
(function () {
  var A;
  var PHONE_APP = /smartphone-link|phone link|ihr smartphone|your phone/i;

  function clean(s) { return String(s || "").replace(/\s+/g, " ").trim(); }
  function age(t) {
    var m = Math.floor((Date.now() - t) / 60000);
    return m < 1 ? "jetzt" : m < 60 ? "vor " + m + " Min." : m < 1440 ? "vor " + Math.floor(m / 60) + " Std." : "vor " + Math.floor(m / 1440) + " Tg.";
  }

  // one notification as a card: app picture (else a bell), bold title, up to 2 lines of text, age
  function card(n) {
    var title = clean(n.title);
    var body = clean(n.body);
    if (!title || PHONE_APP.test(title)) {
      // Phone Link often sends no title: the first line of the text is the headline, the rest the message
      var lines = String(n.body || "").split(/\r?\n/).map(clean).filter(Boolean);
      title = lines.shift() || "";
      body = lines.join(" ");
    }
    var c = document.createElement("span");
    c.className = "ph-note";
    c.innerHTML = '<span class="ph-note-ico"></span><span class="ph-note-body"><span class="ph-note-top"><b></b><span class="ph-note-age"></span></span><span class="ph-note-text"></span></span>';
    var ico = c.querySelector(".ph-note-ico");
    // the notification's own logo (gone after a server restart), else the installed Phone Link icon, else a bell
    var sources = [n.icon, "/app-icon/phonelink"].filter(Boolean);
    var img = document.createElement("img");
    img.alt = "";
    img.onerror = function () {
      if (sources.length) { img.src = sources.shift(); return; }
      ico.innerHTML = Icons.bell;
      ico.classList.add("glyph");
    };
    img.src = sources.shift();
    ico.appendChild(img);
    c.querySelector("b").textContent = title || "Neue Meldung";
    c.querySelector(".ph-note-age").textContent = age(n.time);
    c.querySelector(".ph-note-text").textContent = body;
    return c;
  }

  // Measure each panel separately: mirrors can have a different size from the live widget.
  function renderCards(panel, all) {
    var max = panel.getAttribute("data-rows") === "2" ? 4 : 1;
    var box = panel.querySelector(".ph-notes");
    var more = panel.querySelector(".ph-more");
    box.textContent = "";
    all.slice(0, max).forEach(function (n) { box.appendChild(card(n)); });
    A.show(panel.querySelector(".ph-empty"), all.length === 0);

    // Reserve room for the footer before measuring. Removing a card can add the footer.
    while (true) {
      var rest = all.length - box.childElementCount;
      A.show(more, rest > 0);
      more.textContent = rest > 0 ? "+ " + rest + " weitere · Tippen öffnet Smartphone-Link" : "";
      var last = box.lastElementChild;
      if (!last || last.getBoundingClientRect().bottom <= box.getBoundingClientRect().bottom) break;
      last.remove();
    }
  }
  function renderLast(event) {
    var selector = event && event.type === "edgedeck:mirrors" ? '[data-mid="p-phone"]' : '#p-phone, [data-mid="p-phone"]';
    var all = window.Notifier && Notifier.matching ? Notifier.matching(function (x) { return x.app && PHONE_APP.test(x.app); }) : [];
    document.querySelectorAll(selector).forEach(function (panel) { renderCards(panel, all); });
  }
  function update(s) {
    var p = s && s.phone;
    A.$("phName").textContent = p ? p.name : s && s.error ? s.error : "Kein Smartphone gekoppelt";
    A.show("phBt", Boolean(p));
    A.show("phBat", Boolean(p && p.battery !== null && p.battery !== undefined));
    A.$("p-phone").classList.toggle("ph-off", !p || !p.connected);
    if (!p) { A.$("phSub").textContent = ""; return; }
    A.$("phBtText").textContent = p.connected ? "Verbunden" : "Nicht verbunden";
    A.$("phSub").textContent = p.battery === null || p.battery === undefined ? (p.connected ? "Akku: keine Angabe" : "") : "";
    if (p.battery !== null && p.battery !== undefined) {
      var pct = Math.round(p.battery);
      A.$("phBatPct").textContent = pct + " %";
      A.$("phBatFill").style.width = pct + "%";
      A.$("phBat").classList.toggle("low", pct <= 20);
      A.$("phBat").classList.toggle("mid", pct > 20 && pct <= 40);
    }
  }
  EdgeDeck.register("phone", {
    init: function (api) {
      A = api;
      window.addEventListener("edgedeck:notifications", renderLast);
      window.addEventListener("edgedeck:layout", renderLast); // S <-> M changes how many cards fit
      window.addEventListener("edgedeck:widgets", renderLast); // moved to a page where it has another size
      window.addEventListener("edgedeck:mirrors", renderLast);
      var resize = new ResizeObserver(renderLast);
      resize.observe(A.$("p-phone").querySelector(".ph-main"));
      resize.observe(A.$("p-phone").querySelector(".ph-head"));
      renderLast();
      document.getElementById("p-phone").addEventListener("click", function (ev) {
        if (ev.target.closest("[data-ph='open']")) A.cmd("phone", "openPhoneLink").catch(function () {});
      });
    },
    update: update,
    tick: function (now) { if (now.getSeconds() === 0) renderLast(); }
  });
})();
