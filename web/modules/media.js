/* Wiedergabe-Panel: Windows "Jetzt wird wiedergegeben" (YouTube im Browser, Spotify, Mediaplayer).
 * Touch: Vorschaubild = Wiedergabe/Pause; Knöpfe = zurück / Wiedergabe / weiter;
 * Fortschrittsbalken antippen = an diese Stelle springen; App-Chips = Quelle wechseln. */
(function () {
  var A;
  var s = null;
  var optimisticPlaying = null; // sofortiges Feedback nach Tippen, bis Windows den neuen Status meldet
  var optimisticUntil = 0;

  function cmd(action, params) { return A.cmd("media", action, params).catch(function () {}); }

  function playing() {
    if (optimisticPlaying !== null && Date.now() < optimisticUntil) return optimisticPlaying;
    return Boolean(s && s.current && s.current.status === "Playing");
  }

  function position() {
    var c = s && s.current;
    if (!c || c.position == null) return null;
    var pos = c.position;
    if (c.status === "Playing") {
      var base = c.updatedAt > 1e12 && c.updatedAt <= Date.now() + 5000 ? c.updatedAt : c.receivedAt;
      pos += (Date.now() - base) / 1000;
    }
    return c.duration ? Math.min(pos, c.duration) : pos;
  }

  function renderProgress() {
    var c = s && s.current;
    var show = Boolean(c && c.duration && c.duration > 1);
    A.show("mdProgress", show);
    if (!show) return;
    var pos = position() || 0;
    A.$("mdPos").textContent = A.clockTime(pos);
    A.$("mdDur").textContent = A.clockTime(c.duration);
    A.$("mdBarFill").style.width = Math.max(0, Math.min(100, (pos / c.duration) * 100)) + "%";
    A.$("mdBar").classList.toggle("seekable", Boolean(c.canSeek));
  }

  function update(state) {
    s = state;
    var c = s && s.current;
    if (!c || (!c.title && !c.artist)) {
      A.show("mdMain", false);
      A.show("mdEmpty", true);
      A.$("mdApp").textContent = "";
      A.$("mdEmpty").textContent = s && s.error ? s.error : "Es wird gerade nichts abgespielt.";
      return;
    }
    A.show("mdEmpty", false);
    A.show("mdMain", true);
    A.$("mdApp").textContent = c.appName || "";
    A.$("mdTitle").textContent = c.title || "Unbekannter Titel";
    A.$("mdArtist").textContent = [c.artist, c.album].filter(Boolean).join(" · ");

    var art = A.$("mdArtWrap");
    A.setImg(A.$("mdArt"), s.thumbnailUrl);
    A.setImg(A.$("mdArtBg"), s.thumbnailUrl);
    art.classList.toggle("has-img", Boolean(s.thumbnailUrl));

    if (optimisticPlaying !== null && (c.status === "Playing") === optimisticPlaying) optimisticPlaying = null;
    renderButtons();
    renderProgress();

    var box = A.$("mdSessions");
    box.textContent = "";
    var list = s.sessions || [];
    if (list.length > 1) {
      list.forEach(function (x) {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "chip" + (x.id === c.app ? " active" : "");
        b.setAttribute("data-app", x.id);
        b.textContent = x.name;
        box.appendChild(b);
      });
    }
  }

  function renderButtons() {
    var c = s && s.current;
    if (!c) return;
    A.setIcon(A.$("mdPlay"), playing() ? "pause" : "play");
    A.setIcon(A.$("mdPrev"), "prev");
    A.setIcon(A.$("mdNext"), "next");
    A.$("mdPrev").disabled = !c.canPrevious;
    A.$("mdNext").disabled = !c.canNext;
    A.$("mdPlay").disabled = !c.canPlayPause;
    var shuffle = A.$("mdShuffle");
    var repeat = A.$("mdRepeat");
    A.setIcon(shuffle, "shuffle");
    A.setIcon(repeat, c.repeat === "Track" ? "repeatOne" : "repeat");
    shuffle.disabled = !c.canShuffle;
    repeat.disabled = !c.canRepeat;
    shuffle.setAttribute("aria-pressed", String(Boolean(c.shuffle)));
    repeat.setAttribute("aria-pressed", String(c.repeat === "List" || c.repeat === "Track"));
    repeat.setAttribute("aria-label", c.repeat === "List" ? "Liste wiederholen" : c.repeat === "Track" ? "Titel wiederholen" : "Wiederholen");
    A.$("mdArtWrap").classList.toggle("paused", !playing());
  }

  function togglePlay() {
    optimisticPlaying = !playing();
    optimisticUntil = Date.now() + 2500;
    renderButtons();
    cmd("playPause");
  }

  function onTap(ev) {
    var t = ev.target;
    if (!t.closest("#p-media")) return;
    var chip = t.closest("#mdSessions .chip");
    if (chip) { cmd("select", { app: chip.getAttribute("data-app") }); return; }
    var bar = t.closest("#mdBar");
    if (bar) {
      var c = s && s.current;
      if (!c || !c.canSeek || !c.duration) return;
      var r = bar.getBoundingClientRect();
      var frac = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
      cmd("seek", { seconds: frac * c.duration });
      return;
    }
    var a = t.closest("[data-md]");
    if (!a || a.disabled) return;
    var action = a.getAttribute("data-md");
    if (action === "playPause") togglePlay();
    else cmd(action);
  }

  EdgeDeck.register("media", {
    init: function (api) {
      A = api;
      document.body.addEventListener("click", onTap);
      setInterval(function () { if (s && s.current && playing()) renderProgress(); }, 250);
    },
    update: update
  });
})();
