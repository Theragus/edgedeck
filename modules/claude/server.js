// Claude module: shows claude-feed.json from the project folder.
// Claude writes that file while working in your chat (status, notes, answers you want on the Edge).
// There is no official local interface to read claude.ai / desktop-app conversations, so this panel
// shows what Claude posts here, not your chat history.

import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { CMD, POWERSHELL } from "../../server/winpaths.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function create(ctx) {
  const file = path.join(ctx.root, "claude-feed.json");
  let feed = { available: false, items: [] };
  const publish = () => ctx.publish(feed);
  let watcher = null;
  let timer = null;
  let knownWaiting = null; // ids of waiting items already seen (no notifications on first load)

  function load() {
    try {
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      const items = (Array.isArray(data.items) ? data.items : [])
        .filter((it) => it && (it.title || it.text))
        .slice(0, 30)
        .map((it, i) => ({
          id: String(it.id || `${it.time || ""}-${i}`),
          time: it.time || null,
          kind: ["info", "question", "done", "warning"].includes(it.kind) ? it.kind : "info",
          title: String(it.title || ""),
          text: String(it.text || ""),
          chatId: UUID.test(String(it.chatId || "")) ? String(it.chatId) : null,
        }));
      const waitingNow = items.filter((it) => it.kind === "question");
      if (knownWaiting) {
        for (const it of waitingNow) {
          if (!knownWaiting.has(it.id)) {
            ctx.notify({
              title: "Claude wartet auf dich",
              body: it.title,
              action: it.chatId ? { action: "openChat", params: { chatId: it.chatId } } : { ui: "claudeItem", id: it.id },
            });
          }
        }
      }
      knownWaiting = new Set(waitingNow.map((it) => it.id));
      const st = data.status || {};
      feed = {
        available: true,
        updatedAt: data.updatedAt || null,
        status: {
          state: ["working", "waiting", "done", "idle"].includes(st.state) ? st.state : "idle",
          text: String(st.text || ""),
          since: st.since || null,
        },
        items,
      };
    } catch (err) {
      feed = { available: false, error: err.code === "ENOENT" ? "Noch keine Nachrichten von Claude" : `claude-feed.json: ${err.message}`, items: [] };
    }
    publish();
  }

  return {
    async start() {
      load();
      try {
        watcher = fs.watch(path.dirname(file), (_e, name) => {
          if (name === "claude-feed.json") {
            clearTimeout(timer);
            timer = setTimeout(load, 150);
          }
        });
        watcher.on("error", (err) => ctx.log.warn(`feed watch: ${err.message}`));
      } catch {
        timer = setInterval(load, 3000);
      }
    },
    async stop() {
      watcher?.close();
    },
    // Fixed actions only: open Claude Desktop via its documented claude:// links.
    async command(action, params) {
      if (process.platform !== "win32") throw new Error("Nur unter Windows verfügbar.");
      const open = (url) => execFile(CMD, ["/c", "start", "", url], { windowsHide: true });
      if (action === "newChat") {
        open("claude://claude.ai/new");
        return { ok: true };
      }
      if (action === "newCode") {
        open("claude://code/new");
        return { ok: true };
      }
      if (action === "openChat") {
        const id = String(params.chatId || "");
        if (!UUID.test(id)) throw new Error("Ungültige Chat-ID.");
        open(`claude://claude.ai/chat/${id}`);
        return { ok: true };
      }
      if (action === "dictate") {
        const script = path.join(ctx.root, "modules", "claude", "dictate.ps1");
        execFile(POWERSHELL, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script], { windowsHide: true }, (err) => {
          if (err) ctx.log.warn(`dictate failed: ${err.message}`);
        });
        return { ok: true };
      }
      throw new Error(`Unbekannte Aktion ${action}`);
    },
  };
}
