/* Claude-Panel: "Neuer Chat", "Diktieren" (experimentell) und nur die Chats, die auf dich warten.
 * Touch: Eintrag antippen = Chat in Claude Desktop öffnen (wenn verknüpft), sonst ganzen Text zeigen. */
(function () {
  var A;
  var s = null;
  var seen = null;
  var timeFmt = new Intl.DateTimeFormat("de-DE", { hour: "2-digit", minute: "2-digit" });
  var dayFmt = new Intl.DateTimeFormat("de-DE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

  function when(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d)) return "";
    return new Date().toDateString() === d.toDateString() ? timeFmt.format(d) : dayFmt.format(d);
  }

  function waiting() {
    return ((s && s.items) || []).filter(function (it) { return it.kind === "question"; });
  }

  function update(state) {
    s = state;
    var list = A.$("clList");
    var items = waiting();
    A.$("clSub").textContent = items.length ? items.length + (items.length === 1 ? " wartet" : " warten") : "";
    list.textContent = "";
    if (!items.length) {
      var e = document.createElement("div");
      e.className = "cl-empty";
      e.textContent = "Kein Chat wartet auf dich.";
      list.appendChild(e);
    }
    items.forEach(function (it) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "cl-item question";
      b.setAttribute("data-id", it.id);
      var h = document.createElement("div");
      h.className = "h";
      var t = document.createElement("b");
      t.textContent = it.title;
      var tm = document.createElement("span");
      tm.className = "t";
      tm.textContent = when(it.time);
      h.appendChild(t);
      h.appendChild(tm);
      b.appendChild(h);
      if (it.text) {
        var body = document.createElement("div");
        body.className = "b";
        body.textContent = it.text;
        b.appendChild(body);
      }
      var hint = document.createElement("div");
      hint.className = "cl-open";
      hint.textContent = it.chatId ? "Antippen öffnet den Chat" : "Antippen zeigt den ganzen Text";
      b.appendChild(hint);
      list.appendChild(b);
    });

  }

  function openItem(id) {
    var it = waiting().filter(function (x) { return x.id === id; })[0];
    if (!it) return;
    if (it.chatId) { A.cmd("claude", "openChat", { chatId: it.chatId }).catch(function () {}); return; }
    A.$("clSheetKind").textContent = "Wartet auf dich" + (it.time ? " · " + when(it.time) : "");
    A.$("clSheetTitle").textContent = it.title;
    A.$("clSheetText").textContent = it.text;
    A.show("clSheet", true);
  }

  function flash(btn, text) {
    btn.disabled = true;
    btn.classList.add("busy");
    var label = btn.querySelector(".cl-btn-label");
    var visible = label && !label.hasAttribute("hidden");
    var orig = label ? label.textContent : "";
    if (visible) label.textContent = text;
    else A.toast("Claude", text, false, null, 3);
    setTimeout(function () { if (visible) label.textContent = orig; btn.disabled = false; btn.classList.remove("busy"); }, 2500);
  }

  EdgeDeck.register("claude", {
    init: function (api) {
      A = api;
      window.addEventListener("edgedeck:ui", function (ev) {
        if (ev.detail && ev.detail.ui === "claudeItem") openItem(ev.detail.id);
      });
      document.body.addEventListener("click", function (ev) {
        var t = ev.target;
        if (t.id === "clSheet" || t.closest("[data-cl='close']")) { A.show("clSheet", false); return; }
        var act = t.closest("[data-cl-action]");
        if (act && !act.disabled) {
          var a = act.getAttribute("data-cl-action");
          A.cmd("claude", a).then(function () { flash(act, a === "dictate" ? "Neuer Chat – gleich sprechen …" : a === "newCode" ? "Code-Sitzung wird geöffnet …" : "Wird geöffnet …"); }).catch(function () {});
          return;
        }
        var item = t.closest("#clList .cl-item");
        if (item) openItem(item.getAttribute("data-id"));
      });
    },
    update: update
  });
})();
