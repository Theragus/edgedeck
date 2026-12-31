/* Discord-Panel: Sprachkanal, Teilnehmer, Mikro/Ton, Lautstärken, Kanalwechsel, Benachrichtigungen.
 * Touch: Mikro/Kopfhörer-Knopf, Regler; Teilnehmer antippen = Lautstärke / für mich stummschalten;
 * Discord-Symbol = Server & Sprachkanäle (antippen = beitreten); roter Knopf = Kanal verlassen. */
(function () {
  var A;
  var state = null;
  var memberEls = {};
  var openUserId = null;
  var dragging = {};
  var sendTimers = {};
  var guildCache = null;
  var selectedGuild = null;

  function sendLater(key, fn) {
    if (sendTimers[key]) return;
    sendTimers[key] = setTimeout(function () { delete sendTimers[key]; fn(); }, 120);
  }
  function cmd(action, params) { return A.cmd("discord", action, params).catch(function () {}); }

  // ---------------------------------------------------------------- status screens

  function statusScreen(title, text, actionLabel, action) {
    A.show("dcMain", false);
    A.show("dcStatus", true);
    A.$("dcStatusTitle").textContent = title;
    A.$("dcStatusText").textContent = text || "";
    var b = A.$("dcStatusAction");
    if (actionLabel) { b.textContent = actionLabel; b.setAttribute("data-dc", action); b.removeAttribute("hidden"); }
    else b.setAttribute("hidden", "hidden");
  }

  function update(s) {
    state = s;
    A.$("dcHeaderSub").textContent = s && s.user ? s.user.name : "";
    switch (s && s.discord) {
      case "setup": return statusScreen("Discord einrichten", s.error);
      case "offline": return statusScreen("Discord läuft nicht", s.error || "Starte die Discord-Desktop-App.");
      case "connecting": return statusScreen("Verbinde mit Discord …", "");
      case "authorizing": return statusScreen("Freigabe in Discord bestätigen", "Discord zeigt auf dem Hauptmonitor ein Fenster an. Dort auf „Autorisieren“ klicken.");
      case "error": return statusScreen("Discord-Anmeldung fehlgeschlagen", s.error, "Erneut versuchen", "reauthorize");
      case "ready": break;
      default: return statusScreen("Discord", "Warte auf Daten …");
    }
    A.show("dcStatus", false);
    A.show("dcMain", true);
    renderVoice();
  }

  // ---------------------------------------------------------------- main view

  function renderVoice() {
    var v = state.voice || {};
    var ch = state.channel;
    A.setIcon(A.$("dcMute"), v.mute || v.deaf ? "micOff" : "mic");
    A.setIcon(A.$("dcDeaf"), v.deaf ? "headphonesOff" : "headphones");
    A.$("dcMute").classList.toggle("off", Boolean(v.mute || v.deaf));
    A.$("dcDeaf").classList.toggle("off", Boolean(v.deaf));
    A.setIcon(A.$("dcBrowse"), "discord");
    A.setIcon(A.$("dcLeave"), "leave");
    A.$("dcLeave").disabled = !ch;

    var cs = state.connection && state.connection.state;
    A.$("dcDot").className = "conn-dot " + (cs === "VOICE_CONNECTED" ? "ok" : ch ? "warn" : "");
    if (!ch) {
      A.$("dcChanName").textContent = "Kein Sprachkanal";
      A.$("dcChanSub").textContent = "";
      A.show("dcIdle", true);
      A.show("dcMembers", false);
      renderMembers([]);
      if (openUserId) closeSheets();
      return;
    }
    A.show("dcIdle", false);
    A.show("dcMembers", true);
    A.$("dcChanName").textContent = ch.name;
    var sub = ch.guildName || "";
    var ping = state.connection && state.connection.ping;
    if (ping != null) sub += (sub ? "  ·  " : "") + Math.round(ping) + " ms";
    A.$("dcChanSub").textContent = sub;
    renderMembers(ch.members || []);
    if (openUserId) renderUserSheet();
  }

  function renderMembers(list) {
    var box = A.$("dcMembers");
    var seen = {};
    list.forEach(function (m, i) {
      seen[m.id] = true;
      var el = memberEls[m.id];
      if (!el) {
        el = document.createElement("button");
        el.type = "button";
        el.className = "member";
        el.setAttribute("data-user", m.id);
        el.innerHTML = '<span class="av-wrap"><span class="av-initials"></span><img class="av" alt="" /><span class="badge"></span></span><span class="mname"></span><span class="mvol"></span>';
        memberEls[m.id] = el;
      }
      if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null);
      el.querySelector(".av-initials").textContent = A.initials(m.name);
      A.setImg(el.querySelector(".av"), m.avatarUrl);
      el.querySelector(".mname").textContent = m.name;
      var muted = m.selfMute || m.serverMute;
      var deaf = m.selfDeaf || m.serverDeaf;
      el.classList.toggle("speaking", Boolean(m.speaking) && !muted && !m.localMute);
      el.classList.toggle("is-me", Boolean(m.isMe));
      el.classList.toggle("local-mute", Boolean(m.localMute));
      var badge = el.querySelector(".badge");
      var icon = deaf ? "headphonesOff" : muted ? "micOff" : m.localMute ? "speakerOff" : "";
      badge.className = "badge" + (icon ? " on" : "") + (m.localMute && !deaf && !muted ? " local" : "");
      if (icon) A.setIcon(badge, icon); else { badge.innerHTML = ""; badge.removeAttribute("data-cur"); }
      el.querySelector(".mvol").textContent = !m.isMe && m.volume !== 100 ? m.volume + " %" : "";
    });
    Object.keys(memberEls).forEach(function (id) {
      if (!seen[id]) { memberEls[id].remove(); delete memberEls[id]; }
    });
    box.classList.toggle("many", list.length > 6);
    box.classList.toggle("lots", list.length > 12);
  }

  function syncSlider(id, labelId, value, kind) {
    var s = A.$(id);
    if (value == null) return;
    if (!dragging[kind]) s.value = String(value);
    A.$(labelId).textContent = (dragging[kind] ? s.value : value) + " %";
  }

  // ---------------------------------------------------------------- sheets

  function closeSheets() {
    openUserId = null;
    A.show("dcUserSheet", false);
    A.show("dcBrowserSheet", false);
  }

  function member(id) {
    var list = (state && state.channel && state.channel.members) || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  function renderUserSheet() {
    var m = member(openUserId);
    if (!m) { closeSheets(); return; }
    A.$("dcUserName").textContent = m.name;
    A.$("dcUserInitials").textContent = A.initials(m.name);
    A.setImg(A.$("dcUserAvatar"), m.avatarUrl);
    if (!dragging.user) A.$("dcUserVol").value = String(m.volume);
    A.$("dcUserVolVal").textContent = (dragging.user ? A.$("dcUserVol").value : m.volume) + " %";
    var b = A.$("dcUserMute");
    b.textContent = m.localMute ? "Für mich wieder hören" : "Für mich stummschalten";
    b.classList.toggle("danger", Boolean(m.localMute));
  }

  function openUser(id) {
    var m = member(id);
    if (!m || m.isMe) return;
    openUserId = id;
    dragging.user = false;
    renderUserSheet();
    A.show("dcUserSheet", true);
  }

  function openBrowser() {
    A.show("dcBrowserSheet", true);
    if (!guildCache) { A.$("dcGuilds").textContent = "Server werden geladen …"; A.$("dcChannels").textContent = ""; }
    else renderGuilds();
    A.cmd("discord", "listGuilds").then(function (r) {
      guildCache = (r && r.guilds) || [];
      renderGuilds();
      var first = (state && state.channel && state.channel.guildId) || selectedGuild || (guildCache[0] && guildCache[0].id);
      if (first) selectGuild(first);
    }).catch(function () { A.$("dcGuilds").textContent = "Server konnten nicht geladen werden."; });
  }

  function renderGuilds() {
    var box = A.$("dcGuilds");
    box.textContent = "";
    guildCache.forEach(function (g) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "guild" + (g.id === selectedGuild ? " selected" : "");
      b.setAttribute("data-guild", g.id);
      var ic = document.createElement("span");
      ic.className = "guild-icon";
      ic.textContent = A.initials(g.name);
      if (g.iconUrl) {
        var img = document.createElement("img");
        img.alt = "";
        img.onerror = function () { img.remove(); };
        img.src = g.iconUrl;
        ic.appendChild(img);
      }
      var n = document.createElement("span");
      n.className = "guild-name";
      n.textContent = g.name;
      b.appendChild(ic);
      b.appendChild(n);
      box.appendChild(b);
    });
  }

  function selectGuild(id) {
    selectedGuild = id;
    document.querySelectorAll("#dcGuilds .guild").forEach(function (b) { b.classList.toggle("selected", b.getAttribute("data-guild") === id); });
    var box = A.$("dcChannels");
    box.textContent = "Kanäle werden geladen …";
    A.cmd("discord", "listChannels", { guildId: id }).then(function (r) {
      if (selectedGuild !== id) return;
      box.textContent = "";
      var list = (r && r.channels) || [];
      if (!list.length) { box.textContent = "Keine sichtbaren Sprachkanäle."; return; }
      list.forEach(function (c) {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "channel" + (state && state.channel && state.channel.id === c.id ? " current" : "");
        b.setAttribute("data-channel", c.id);
        var ic = document.createElement("span");
        ic.className = "channel-icon";
        ic.innerHTML = Icons.voice;
        var n = document.createElement("span");
        n.textContent = c.name;
        b.appendChild(ic);
        b.appendChild(n);
        box.appendChild(b);
      });
    }).catch(function () { box.textContent = "Kanäle konnten nicht geladen werden."; });
  }

  // ---------------------------------------------------------------- input

  function onTap(ev) {
    var t = ev.target;
    if (t.classList && t.classList.contains("sheet")) { closeSheets(); return; }
    var g = t.closest("#dcGuilds .guild");
    if (g) { selectGuild(g.getAttribute("data-guild")); return; }
    var c = t.closest("#dcChannels .channel");
    if (c) {
      var id = c.getAttribute("data-channel");
      if (state && state.channel && state.channel.id === id) { closeSheets(); return; }
      A.cmd("discord", "join", { channelId: id }).then(closeSheets).catch(function () {});
      return;
    }
    var m = t.closest("#dcMembers .member");
    if (m) { openUser(m.getAttribute("data-user")); return; }
    var a = t.closest("[data-dc]");
    if (!a) return;
    switch (a.getAttribute("data-dc")) {
      case "toggleMute": cmd("toggleMute"); break;
      case "toggleDeaf": cmd("toggleDeaf"); break;
      case "leave": cmd("leave"); break;
      case "openBrowser": openBrowser(); break;
      case "closeSheet": closeSheets(); break;
      case "toggleUserMute": if (openUserId) cmd("toggleUserMute", { userId: openUserId }); break;
      case "resetUserVolume": if (openUserId) { A.$("dcUserVol").value = "100"; cmd("setUserVolume", { userId: openUserId, value: 100 }); } break;
      case "reauthorize": cmd("reauthorize"); break;
    }
  }

  function bindVolume(id, kind, action, labelId) {
    var s = A.$(id);
    var push = function () { cmd(action, { value: Number(s.value) }); };
    s.addEventListener("input", function () {
      dragging[kind] = true;
      A.$(labelId).textContent = s.value + " %";
      sendLater(kind, push);
    });
    s.addEventListener("change", function () {
      push();
      setTimeout(function () { dragging[kind] = false; }, 600);
    });
  }

  EdgeDeck.register("discord", {
    init: function (api) {
      A = api;
      document.body.addEventListener("click", onTap);
      var uv = A.$("dcUserVol");
      var pushUser = function () { if (openUserId) cmd("setUserVolume", { userId: openUserId, value: Number(uv.value) }); };
      uv.addEventListener("input", function () {
        dragging.user = true;
        A.$("dcUserVolVal").textContent = uv.value + " %";
        sendLater("user", pushUser);
      });
      uv.addEventListener("change", function () {
        pushUser();
        setTimeout(function () { dragging.user = false; }, 600);
      });
    },
    update: update
  });
})();
