// Media module: Windows "now playing" (SMTC) - YouTube in Edge/Chrome, Spotify, media players.
// Spawns media-helper.ps1 under Windows PowerShell 5.1 and talks JSON lines with it.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";
import readline from "node:readline";
import fs from "node:fs";
import { POWERSHELL } from "../../server/winpaths.js";

const APP_NAMES = [
  [/msedge/i, "Microsoft Edge"],
  [/chrome/i, "Chrome"],
  [/firefox|308046B0AF4A39CB/i, "Firefox"],
  [/spotify/i, "Spotify"],
  [/vlc/i, "VLC"],
  [/zunemusic|music\.ui/i, "Media Player"],
  [/opera/i, "Opera"],
  [/brave/i, "Brave"],
  [/discord/i, "Discord"],
  [/applemusic/i, "Apple Music"],
  [/amazonmusic/i, "Amazon Music"],
  [/tidal/i, "TIDAL"],
  [/deezer/i, "Deezer"],
  [/musicbee/i, "MusicBee"],
  [/foobar2000/i, "foobar2000"],
];
// Known apps first, then the Start-menu name from the helper, then a readable guess from the app id
// (packaged apps: "Publisher.AppName_hash!App", desktop apps: "something.exe").
function appName(id, names) {
  if (!id) return "Unbekannt";
  const known = APP_NAMES.find(([re]) => re.test(id));
  if (known) return known[1];
  const fromStart = names && typeof names[id] === "string" && names[id].trim();
  if (fromStart) return fromStart.slice(0, 40);
  const pkg = /^[^.!_]+\.([^_!]+)_[a-z0-9]+!/i.exec(id);
  let base = pkg ? pkg[1] : id.split(/[\\/]/).pop().replace(/\.exe$/i, "");
  base = base.replace(/(Win|Desktop|App)$/, "").replace(/([a-z])([A-Z])/g, "$1 $2").trim();
  return (base || id).slice(0, 40);
}

export default function create(ctx) {
  let child = null;
  let stopped = false;
  let restartDelay = 2000;
  let thumb = { key: null, hash: null, mime: null, data: null };
  let last = { available: false, error: null, sessions: [], current: null };

  // diagnostics for remote debugging: <project>/logs/media.log (kept small)
  const logFile = path.join(ctx.root, "logs", "media.log");
  function diag(message) {
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      try {
        if (fs.statSync(logFile).size > 200 * 1024) fs.renameSync(logFile, logFile + ".old");
      } catch {
        /* no file yet */
      }
      fs.appendFileSync(logFile, `${new Date().toISOString()} ${message}\n`);
    } catch {
      /* ignore */
    }
  }

  const publish = () => ctx.publish({ ...last, thumbnailUrl: last.current && thumb.hash && thumb.key === last.current.key ? `/api/media/thumb?h=${thumb.hash}` : null });

  ctx.route(async (sub, _req, res, url) => {
    if (sub === "/thumb" && thumb.data && url.searchParams.get("h") === thumb.hash) {
      res.writeHead(200, { "Content-Type": thumb.mime || "image/jpeg", "Cache-Control": "max-age=3600" });
      res.end(thumb.data);
    } else {
      res.writeHead(404).end();
    }
  });

  function helperCommand() {
    if (process.env.EDGEDECK_MEDIA_HELPER) {
      // test hook: "node path/to/mock.js"
      const [cmd, ...args] = process.env.EDGEDECK_MEDIA_HELPER.split(" ");
      return [cmd, args];
    }
    const script = path.join(ctx.root, "modules", "media", "media-helper.ps1");
    return [POWERSHELL, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, "-PollMs", String(ctx.config.pollMs || 700)]];
  }

  function launch() {
    if (stopped) return;
    if (process.platform !== "win32" && !process.env.EDGEDECK_MEDIA_HELPER) {
      last = { ...last, error: "Mediensteuerung gibt es nur unter Windows." };
      publish();
      return;
    }
    const [cmd, args] = helperCommand();
    child = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    const rl = readline.createInterface({ input: child.stdout });
    rl.on("line", (line) => {
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (msg.type === "ready") {
        restartDelay = 2000;
        last.available = true;
        last.error = null;
        publish();
      } else if (msg.type === "state") {
        const names = msg.names && typeof msg.names === "object" ? msg.names : {};
        const sessions = (Array.isArray(msg.sessions) ? msg.sessions : msg.sessions ? [msg.sessions] : []).map((id) => ({ id, name: appName(id, names) }));
        const c = msg.current;
        last = {
          available: true,
          error: null, // a good state clears an earlier helper error
          sessions,
          current: c ? { ...c, appName: appName(c.app, names), receivedAt: Date.now() } : null,
        };
        publish();
      } else if (msg.type === "thumb") {
        const data = msg.data ? Buffer.from(msg.data, "base64") : null;
        if (data) diag(`thumbnail received: ${data.length} bytes, ${msg.mime}`);
        thumb = { key: msg.key, mime: msg.mime, data, hash: data ? createHash("sha1").update(data).digest("hex").slice(0, 16) : null };
        publish();
      } else if (msg.type === "log") {
        diag(msg.message);
      } else if (msg.type === "error") {
        ctx.log.warn(`helper: ${msg.message}`);
        diag(`ERROR ${msg.message}`);
        last = { ...last, error: `Medien-Helfer: ${msg.message}` };
        publish();
      }
    });
    child.stderr.on("data", (d) => {
      const text = String(d).trim().slice(0, 500);
      ctx.log.warn(`helper stderr: ${text}`);
      diag(`STDERR ${text}`);
    });
    diag(`helper started: ${cmd} ${args.join(" ")}`);
    child.on("exit", (code) => {
      child = null;
      if (stopped) return;
      last = { ...last, available: false, error: `Medien-Helfer beendet (Code ${code}), starte neu …` };
      publish();
      setTimeout(launch, restartDelay);
      restartDelay = Math.min(restartDelay * 2, 60000);
    });
    child.on("error", (err) => ctx.log.warn(`cannot start media helper: ${err.message}`));
  }

  return {
    async start() {
      publish();
      launch();
    },
    async stop() {
      stopped = true;
      child?.stdin.end();
      child?.kill();
    },
    async command(action, params = {}) {
      const allowed = {
        playPause: {}, next: {}, previous: {}, shuffle: {}, repeat: {},
        seek: { seconds: Number(params.seconds) || 0 },
        select: { app: String(params.app || "") },
      };
      if (!Object.hasOwn(allowed, action)) throw new Error(`Unbekannte Aktion ${action}`);
      if (!child) throw new Error("Medien-Helfer läuft nicht.");
      child.stdin.write(JSON.stringify({ cmd: action, ...allowed[action] }) + "\n");
      return { ok: true };
    },
  };
}
