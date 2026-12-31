/* PC-Auslastung: CPU (gesamt + je Kern), RAM, NVIDIA-GPU (Last, Temperatur, Strom, VRAM, Lüfter).
 * Werte kommen alle 2 s vom Server (modules/pc). Verlauf der letzten Minute als Linie. */
(function () {
  var A;
  var de = function (n, d) { return n.toLocaleString("de-DE", { minimumFractionDigits: d || 0, maximumFractionDigits: d || 0 }); };
  var GB = 1024 * 1024 * 1024;

  // level for colors: normal / warm / hot
  function level(v, warm, hot) { return v === null || v === undefined ? "" : v >= hot ? "hot" : v >= warm ? "warm" : ""; }

  function meter(prefix, value, hist) {
    var v = value === null || value === undefined ? null : Math.max(0, Math.min(100, value));
    A.$(prefix + "Val").textContent = v === null ? "–" : de(Math.round(v));
    A.$(prefix + "Bar").style.width = (v || 0) + "%";
    A.$(prefix === "pcCpu" ? "pcCpu" : "pcGpu").setAttribute("data-level", level(v, 70, 90));
    // sparkline: x = sample index (0..29), y = 100 - load; missing samples are skipped
    var pts = [];
    (hist || []).forEach(function (h, i, all) {
      if (h === null || h === undefined) return;
      pts.push(i + (29 - (all.length - 1)) + "," + (100 - Math.max(0, Math.min(100, h))).toFixed(1));
    });
    A.$(prefix + "Line").setAttribute("points", pts.join(" "));
    A.$(prefix + "Area").setAttribute("points", pts.length ? pts[0].split(",")[0] + ",100 " + pts.join(" ") + " " + pts[pts.length - 1].split(",")[0] + ",100" : "");
  }

  function cores(list) {
    var box = A.$("pcCores");
    if (box.children.length !== list.length) {
      box.textContent = "";
      list.forEach(function () { var c = document.createElement("span"); c.appendChild(document.createElement("i")); box.appendChild(c); });
    }
    list.forEach(function (v, i) {
      var c = box.children[i];
      c.firstChild.style.height = v + "%";
      c.setAttribute("data-level", level(v, 70, 90));
    });
  }

  function update(s) {
    if (!s || !s.available) return;
    meter("pcCpu", s.cpu && s.cpu.load, s.history && s.history.cpu);
    if (s.cpu && s.cpu.cores) cores(s.cpu.cores);
    A.$("pcCpuMeta").textContent = s.ram ? "RAM " + de(s.ram.used / GB, 1) + " / " + de(Math.round(s.ram.total / GB)) + " GB" : "";
    var g = s.gpu;
    A.show("pcGpu", Boolean(g));
    A.$("pcSub").textContent = g ? g.name : "";
    if (!g) return;
    meter("pcGpu", g.load, s.history && s.history.gpu);
    var t = A.$("pcGpuTemp");
    t.textContent = g.temp === null ? "" : de(g.temp) + " °C";
    t.setAttribute("data-level", level(g.temp, 75, 85));
    // non-breaking spaces ( ) keep number and unit on one line when the meta line wraps
    var meta = [];
    if (g.power !== null) meta.push(de(Math.round(g.power)) + " W");
    if (g.memUsed !== null && g.memTotal) meta.push("VRAM " + de(g.memUsed / 1024, 1) + " / " + de(Math.round(g.memTotal / 1024)) + " GB");
    if (g.fan !== null) meta.push("Lüfter " + de(g.fan) + " %");
    A.$("pcGpuMeta").textContent = meta.join(" · ");
  }

  EdgeDeck.register("pc", {
    init: function (api) { A = api; },
    update: update
  });
})();
