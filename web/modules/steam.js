/* Steam: Downloads (Fortschritt, Tempo, Restzeit) und "Zuletzt gespielt" (5 Spiele per Tipp starten).
 * Touch: Download-Liste antippen = Steam-Downloadseite auf dem Hauptmonitor; Spiel-Kachel antippen = Spiel starten. */
(function () {
  var A;
  var s = null;
  var launching = {};
  var nf = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 0 });

  function playtime(min) {
    if (!min) return "";
    if (min < 60) return min + " Min. gespielt";
    return nf.format(Math.round(min / 60)) + " Std. gespielt";
  }

  function renderDownloads() {
    var box = A.$("stList");
    box.textContent = "";
    var list = (s && s.downloads) || [];
    var active = list.filter(function (d) { return d.status === "Lädt herunter"; });
    var rate = active.reduce(function (sum, d) { return sum + (d.bytesPerSecond || 0); }, 0);
    A.$("stSub").textContent = rate > 0 ? A.bytes(rate) + "/s" : list.length ? list.length + " in der Liste" : "";
    if (s && s.error) {
      var err = document.createElement("div");
      err.className = "st-empty";
      err.textContent = s.error;
      box.appendChild(err);
      return;
    }
    if (!list.length) {
      var e = document.createElement("div");
      e.className = "st-empty";
      e.textContent = "Keine aktiven Downloads.";
      box.appendChild(e);
    }
    list.forEach(function (d) {
      var row = document.createElement("div");
      row.className = "st-item" + (d.status === "Pausiert" ? " paused" : d.status === "In Warteschlange" ? " queued" : "");
      var img = document.createElement("img");
      img.className = "st-art";
      img.alt = "";
      img.src = "/api/steam/art/" + d.appid + "?type=header";
      img.onerror = function () { img.style.visibility = "hidden"; };
      var body = document.createElement("div");
      body.className = "st-body";
      var name = document.createElement("div");
      name.className = "st-name";
      name.textContent = d.name;
      var meta = document.createElement("div");
      meta.className = "st-meta";
      var parts = [d.status];
      if (d.total) parts.push(A.bytes(d.downloaded) + " von " + A.bytes(d.total));
      if (d.bytesPerSecond) parts.push(A.bytes(d.bytesPerSecond) + "/s");
      if (d.etaSeconds) parts.push("noch " + A.duration(d.etaSeconds));
      meta.textContent = parts.join(" · ");
      var bar = document.createElement("div");
      bar.className = "st-bar";
      var fill = document.createElement("div");
      fill.style.width = (d.percent || 0).toFixed(1) + "%";
      bar.appendChild(fill);
      var pct = document.createElement("div");
      pct.className = "st-pct";
      pct.textContent = d.percent != null ? Math.floor(d.percent) + " %" : "";
      body.appendChild(name);
      body.appendChild(meta);
      body.appendChild(bar);
      row.appendChild(img);
      row.appendChild(body);
      row.appendChild(pct);
      box.appendChild(row);
    });
    var fin = (s && s.finished) || [];
    if (fin.length) {
      var f = document.createElement("div");
      f.className = "st-done";
      f.textContent = "Fertig: " + fin.map(function (x) { return x.name + " (" + A.ago(x.at) + ")"; }).join(" · ");
      box.appendChild(f);
    }
  }

  function renderRecent() {
    var box = A.$("rgList");
    var list = (s && s.recent) || [];
    var key = list.map(function (g) { return g.appid; }).join(",");
    if (box.getAttribute("data-key") === key && box.children.length) {
      // nur Zeiten aktualisieren
      list.forEach(function (g, i) {
        var t = box.children[i] && box.children[i].querySelector(".rg-when");
        if (t) t.textContent = A.ago(g.lastPlayed);
      });
      return;
    }
    box.setAttribute("data-key", key);
    box.textContent = "";
    if (!list.length) {
      var e = document.createElement("div");
      e.className = "st-empty";
      e.textContent = s && s.error ? s.error : "Keine zuletzt gespielten Spiele gefunden.";
      box.appendChild(e);
      return;
    }
    list.forEach(function (g) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "rg-game";
      b.setAttribute("data-appid", g.appid);
      var art = document.createElement("div");
      art.className = "rg-art";
      var ph = document.createElement("span");
      ph.className = "rg-ph";
      ph.textContent = g.name;
      // square tile: library hero (cropped) + transparent game logo; fallback header image
      var hero = document.createElement("img");
      hero.className = "rg-hero";
      hero.alt = "";
      hero.src = "/api/steam/art/" + g.appid + "?type=hero";
      hero.onerror = function () {
        if (hero.getAttribute("data-fb")) { hero.remove(); return; }
        hero.setAttribute("data-fb", "1");
        hero.className = "rg-hero header";
        hero.src = "/api/steam/art/" + g.appid + "?type=header";
        logo.remove();
      };
      var logo = document.createElement("img");
      logo.className = "rg-logo";
      logo.alt = "";
      logo.src = "/api/steam/art/" + g.appid + "?type=logo";
      logo.onload = function () { ph.style.visibility = "hidden"; };
      logo.onerror = function () { logo.remove(); };
      hero.addEventListener("load", function () { if (hero.classList.contains("header")) ph.style.visibility = "hidden"; });
      var play = document.createElement("span");
      play.className = "rg-play";
      play.innerHTML = Icons.play;
      art.appendChild(ph);
      art.appendChild(hero);
      art.appendChild(logo);
      art.appendChild(play);
      var name = document.createElement("div");
      name.className = "rg-name";
      name.textContent = g.name;
      var when = document.createElement("div");
      when.className = "rg-when";
      when.textContent = A.ago(g.lastPlayed);
      var pt = document.createElement("div");
      pt.className = "rg-pt";
      pt.textContent = playtime(g.playtimeMinutes);
      b.appendChild(art);
      b.appendChild(name);
      b.appendChild(when);
      b.appendChild(pt);
      box.appendChild(b);
    });
  }

  EdgeDeck.register("steam", {
    init: function (api) {
      A = api;
      document.body.addEventListener("click", function (ev) {
        var t = ev.target;
        var g = t.closest("#rgList .rg-game");
        if (g) {
          var id = g.getAttribute("data-appid");
          if (launching[id]) return;
          launching[id] = true;
          g.classList.add("starting");
          var name = g.querySelector(".rg-name").textContent;
          A.cmd("steam", "launch", { appid: id }).then(function () {
            A.toast("Steam", name + " wird gestartet …", false, null, 5);
          }).catch(function () {}).then(function () {
            setTimeout(function () { launching[id] = false; g.classList.remove("starting"); }, 8000);
          });
          return;
        }
        if (t.closest("#stList")) A.cmd("steam", "openDownloads").catch(function () {});
      });
    },
    update: function (state) { s = state; renderDownloads(); renderRecent(); },
    tick: function () { if (s) renderRecent(); }
  });
})();
