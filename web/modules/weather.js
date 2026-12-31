/* Wetter-Panel (Open-Meteo über den EdgeDeck-Server).
 * Touch: auf das aktuelle Wetter tippen = aktualisieren; auf einen Tag tippen = Stundenwerte dieses Tages. */
(function () {
  var A;
  var last = null;
  var selectedDay = null; // null = nächste Stunden
  var dayFmt = new Intl.DateTimeFormat("de-DE", { weekday: "short" });
  var longDayFmt = new Intl.DateTimeFormat("de-DE", { weekday: "long", day: "numeric", month: "long" });
  var nf = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 0 });
  var deg = function (v) { return v == null ? "–" : nf.format(Math.round(v)) + "°"; };
  var hhmm = function (iso) { return iso ? iso.slice(11, 16) : "–"; };

  function iconName(kind, isDay) {
    if (kind === "clear") return isDay === false ? "moon" : "clear";
    return kind || "cloudy";
  }

  function cell(cls, parts) {
    var d = document.createElement("button");
    d.type = "button";
    d.className = cls;
    parts.forEach(function (p) {
      var el = document.createElement("div");
      el.className = p[0];
      if (p[0] === "i") { el.innerHTML = Icons[p[1]] || ""; el.classList.add("i-" + p[1]); }
      else if (p[2]) { el.textContent = p[1]; var s = document.createElement("span"); s.textContent = p[2]; el.appendChild(s); }
      else el.textContent = p[1];
      d.appendChild(el);
    });
    return d;
  }

  function renderHours(panel) {
    panel = panel || A.$("p-weather");
    var box = panel.querySelector(".wx-hours");
    box.textContent = "";
    var hours;
    var label = panel.querySelector(".wx-label");
    var showDays = panel.dataset.size === "m" || panel.classList.contains("wx-expanded");
    var day = showDays ? selectedDay : null;
    if (day && last.dayHours && last.dayHours[day]) {
      // 8 Werte über den Tag (alle 3 Stunden)
      hours = last.dayHours[day].filter(function (_h, i) { return i % 3 === 0; }).slice(0, 8);
      label.textContent = longDayFmt.format(new Date(day + "T12:00:00")) + " – alle 3 Stunden";
    } else {
      day = null;
      hours = (last.hours || []).slice(0, 8);
      label.textContent = "";
    }
    if (panel === A.$("p-weather")) selectedDay = day;
    hours.forEach(function (h) {
      box.appendChild(cell("wx-hour", [["h", hhmm(h.time)], ["i", iconName(h.kind)], ["t", deg(h.temp)], ["r", h.rain ? h.rain + " %" : ""]]));
    });
    panel.querySelectorAll(".wx-day").forEach(function (el) {
      el.classList.toggle("selected", el.getAttribute("data-date") === day);
    });
  }

  function setExpanded(expanded) {
    A.$("p-weather").classList.toggle("wx-expanded", expanded);
    A.$("wxMore").setAttribute("aria-expanded", String(expanded));
    A.$("wxMore").textContent = expanded ? "Zurück" : "5 Tage";
  }

  function syncForecast() {
    var panel = A.$("p-weather");
    if (panel.dataset.size !== "k" && panel.classList.contains("wx-expanded")) setExpanded(false);
    if (last && selectedDay) renderHours();
    syncMirrors();
  }

  // A collapsed K copy must show upcoming hours even while M displays a selected day.
  function syncMirrors() {
    if (last) document.querySelectorAll('[data-mid="p-weather"]:has(.wx-day.selected)').forEach(renderHours);
  }

  // ---------------------------------------------------------------- Luftqualität (Europäischer LQI)
  var AQ = [
    { max: 20, label: "Gut", color: "#50f0e6" },
    { max: 40, label: "Ausreichend", color: "#50ccaa" },
    { max: 60, label: "Mäßig", color: "#f0e641" },
    { max: 80, label: "Schlecht", color: "#ff5050" },
    { max: 100, label: "Sehr schlecht", color: "#c0304a" },
    { max: Infinity, label: "Extrem schlecht", color: "#9b3dbb" }
  ];
  var ARC = 2 * Math.PI * 50 * 0.75;
  function aqCat(v) { for (var i = 0; i < AQ.length; i++) if (v < AQ[i].max || i === AQ.length - 1) return AQ[i]; }
  var ug = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 0 });

  function renderAir(air) {
    var g = A.$("aqGauge");
    if (!air || air.aqi == null) { A.show(g, false); return; }
    A.show(g, true);
    var v = Math.round(air.aqi);
    var cat = aqCat(v);
    var frac = Math.max(0, Math.min(1, v / 100));
    A.$("aqNum").textContent = v;
    A.$("aqNum").style.color = cat.color;
    A.$("aqLabel").textContent = cat.label;
    A.$("aqLabel").style.color = cat.color;
    var arc = A.$("aqArc");
    arc.setAttribute("stroke-dasharray", (ARC * frac).toFixed(2) + " 400");
    arc.style.stroke = cat.color;
    var ang = (135 + 270 * frac) * Math.PI / 180;
    var dot = A.$("aqDot");
    dot.setAttribute("cx", (60 + 50 * Math.cos(ang)).toFixed(2));
    dot.setAttribute("cy", (60 + 50 * Math.sin(ang)).toFixed(2));
    dot.style.stroke = cat.color;

    A.$("aqSheetTitle").textContent = "Luftqualität" + (last && last.place ? " · " + last.place.name : "");
    A.$("aqSheetNum").textContent = v;
    A.$("aqSheetNum").style.color = cat.color;
    A.$("aqSheetLabel").textContent = cat.label;
    A.$("aqSheetLabel").style.color = cat.color;
    var fmt = function (x) { return x == null ? "–" : ug.format(x) + " µg/m³"; };
    A.$("aqPm25").textContent = fmt(air.pm2_5);
    A.$("aqPm10").textContent = fmt(air.pm10);
    A.$("aqNo2").textContent = fmt(air.no2);
    A.$("aqO3").textContent = fmt(air.o3);
    var sc = A.$("aqScale");
    sc.textContent = "";
    AQ.forEach(function (c, i) {
      var d = document.createElement("div");
      d.className = "aq-band" + (c === cat ? " current" : "");
      d.style.setProperty("--c", c.color);
      var r = document.createElement("div");
      r.className = "r";
      r.textContent = i === AQ.length - 1 ? "> 100" : (i * 20) + "–" + c.max;
      var l = document.createElement("div");
      l.className = "l";
      l.textContent = c.label;
      d.appendChild(r);
      d.appendChild(l);
      sc.appendChild(d);
    });
    A.$("aqSource").textContent = "Quellen: Wetter Open-Meteo · Luftqualität " + (air.source || "CAMS · Open-Meteo") + (air.time ? " · Stand " + air.time.slice(11, 16) + " Uhr" : "");
  }

  function update(s) {
    last = s;
    if (!s || !s.current) {
      A.$("wxText").textContent = s && s.error ? "Wetter nicht verfügbar: " + s.error : "Wetter wird geladen …";
      return;
    }
    var c = s.current;
    A.setIcon(A.$("wxIcon"), iconName(c.kind, c.isDay));
    A.$("wxIcon").className = "wx-icon i-" + iconName(c.kind, c.isDay);
    A.$("wxTemp").textContent = deg(c.temp);
    A.$("wxText").textContent = c.text + (s.error ? "  (veraltet)" : "");
    A.$("wxPlace").textContent = s.place ? s.place.name : "";
    A.$("wxFeels").textContent = "Gefühlt " + deg(c.feels) + "  ·  " + nf.format(c.humidity) + " % Luftf.";
    A.$("wxWind").textContent = "Wind " + nf.format(c.wind) + " km/h";
    var today = (s.days || [])[0];
    A.$("wxSun").textContent = today ? "↑ " + hhmm(today.sunrise) + "   ↓ " + hhmm(today.sunset) : "";

    var days = A.$("wxDays");
    days.textContent = "";
    (s.days || []).slice(0, 5).forEach(function (d, i) {
      var name = i === 0 ? "Heute" : i === 1 ? "Morgen" : dayFmt.format(new Date(d.date + "T12:00:00"));
      var el = cell("wx-day", [["d", name], ["i", iconName(d.kind)], ["mm", deg(d.max) + " ", deg(d.min)], ["r", d.rain ? d.rain + " %" : ""]]);
      el.setAttribute("data-date", d.date);
      days.appendChild(el);
    });
    A.$("wxUpdated").textContent = "Stand " + new Date(s.updatedAt).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }) + " · Open-Meteo" + (s.air ? " · Luft: CAMS" : "");
    renderAir(s.air);
    renderHours();
  }

  EdgeDeck.register("weather", {
    init: function (api) {
      A = api;
      window.addEventListener("edgedeck:layout", syncForecast);
      window.addEventListener("edgedeck:widgets", syncForecast);
      window.addEventListener("edgedeck:mirrors", syncMirrors);
      A.$("wxMore").addEventListener("click", function () {
        setExpanded(!A.$("p-weather").classList.contains("wx-expanded"));
        if (last) renderHours();
      });
      A.$("wxNow").addEventListener("click", function () {
        A.toast("Wetter", "Wird aktualisiert …", false, null, 3);
        A.cmd("weather", "refresh").catch(function () {});
      });
      A.$("aqGauge").addEventListener("click", function () { A.show("aqSheet", true); });
      document.body.addEventListener("click", function (ev) {
        if (ev.target.id === "aqSheet" || ev.target.closest("[data-aq='close']")) A.show("aqSheet", false);
      });
      A.$("wxDays").addEventListener("click", function (ev) {
        var el = ev.target.closest(".wx-day");
        if (!el || !last) return;
        var date = el.getAttribute("data-date");
        selectedDay = selectedDay === date ? null : date;
        renderHours();
      });
    },
    update: update
  });
})();
