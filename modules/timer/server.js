// Timer module: one countdown with pause, +1 minute and cancel; remembers the last 3 durations.
// The server keeps the timer (survives page reloads and server restarts: %APPDATA%\edgedeck\timer.json).
// When it ends: EdgeDeck notification + a Windows notification with the Windows alarm sound (toast.ps1).

import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { secretsDir } from "../../server/config.js";
import { POWERSHELL } from "../../server/winpaths.js";

const MIN = 60 * 1000;
const DEFAULT_MS = 10 * MIN;
const MAX_MS = 24 * 60 * MIN;

function label(ms) {
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h) return `${h} Std.${m ? ` ${m} Min.` : ""}`;
  if (m && s) return `${m} Min. ${s} Sek.`;
  return m ? `${m} Min.` : `${s} Sek.`;
}

export default function create(ctx) {
  const file = path.join(secretsDir(), "timer.json");
  let st = { setMs: DEFAULT_MS, endsAt: null, pausedLeft: null, totalMs: null, recent: [], done: null };
  let timer = null;

  try {
    st = { ...st, ...JSON.parse(fs.readFileSync(file, "utf8")) };
  } catch {
    /* first start */
  }

  function save() {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(st));
    } catch {
      /* ignore */
    }
  }
  function publish() {
    ctx.publish({ ...st, now: Date.now() });
  }
  function schedule() {
    clearTimeout(timer);
    if (!st.endsAt) return;
    timer = setTimeout(finish, Math.max(0, Math.min(st.endsAt - Date.now(), 2 ** 31 - 1)));
  }

  function finish() {
    if (!st.endsAt) return;
    if (st.endsAt > Date.now() + 500) return schedule(); // woke up too early (very long timers)
    const text = `${label(st.totalMs || st.setMs)} sind um.`;
    st = { ...st, endsAt: null, pausedLeft: null, done: { at: Date.now(), totalMs: st.totalMs } };
    save();
    publish();
    ctx.log.info("timer finished");
    ctx.notify({ title: "Timer abgelaufen", body: text, action: { action: "dismiss", params: {} } });
    if (process.platform === "win32") {
      const script = path.join(ctx.root, "modules", "timer", "toast.ps1");
      execFile(POWERSHELL, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, "-Title", "Timer abgelaufen", "-Body", text], { windowsHide: true }, (err) => {
        if (err) ctx.log.warn(`windows notification failed: ${err.message}`);
      });
    }
  }

  function clampMs(v) {
    const ms = Math.round(Number(v));
    if (!Number.isFinite(ms) || ms < 1000) throw new Error("Ungültige Zeit.");
    return Math.min(ms, MAX_MS);
  }

  return {
    async start() {
      // a timer that ended while the server was off counts as finished now
      if (st.endsAt && st.endsAt <= Date.now()) finish();
      schedule();
      publish();
    },
    async stop() {
      clearTimeout(timer);
    },
    async command(action, params) {
      if (action === "set") {
        st.setMs = clampMs(params.ms);
      } else if (action === "start") {
        const ms = clampMs(params.ms ?? st.setMs);
        st.setMs = ms;
        st.totalMs = ms;
        st.endsAt = Date.now() + ms;
        st.pausedLeft = null;
        st.done = null;
        st.recent = [ms, ...st.recent.filter((r) => r !== ms)].slice(0, 3);
      } else if (action === "pause") {
        if (!st.endsAt) throw new Error("Kein Timer läuft.");
        st.pausedLeft = Math.max(0, st.endsAt - Date.now());
        st.endsAt = null;
      } else if (action === "resume") {
        if (st.pausedLeft == null) throw new Error("Kein Timer pausiert.");
        st.endsAt = Date.now() + st.pausedLeft;
        st.pausedLeft = null;
      } else if (action === "add") {
        const ms = clampMs(params.ms ?? MIN);
        if (st.endsAt) st.endsAt = Math.min(st.endsAt + ms, Date.now() + MAX_MS);
        else if (st.pausedLeft != null) st.pausedLeft = Math.min(st.pausedLeft + ms, MAX_MS);
        else throw new Error("Kein Timer läuft.");
        st.totalMs = (st.totalMs || 0) + ms;
      } else if (action === "cancel") {
        st.endsAt = null;
        st.pausedLeft = null;
        st.totalMs = null;
      } else if (action === "dismiss") {
        st.done = null;
      } else throw new Error(`Unbekannte Aktion ${action}`);
      save();
      schedule();
      publish();
      return { ok: true };
    },
  };
}
