// Windows notifications module: shows new notifications from the Windows notification center
// (WhatsApp, Proton Mail, Claude Desktop, ...) in EdgeDeck's notification system. Read-only.
// Apps in config "skipApps" (default: Discord - the Discord module already reports those) are ignored.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { CMD, POWERSHELL } from "../../server/winpaths.js";
import { secretsDir } from "../../server/config.js";

// App logos are kept on disk next to notifications.json (%APPDATA%\edgedeck\logos\<hash>.<ext>), so the
// notifications saved there still show their picture after a server restart. Named by content hash:
// one file per distinct logo, never overwritten. Oldest files go once there are more than MAX_LOGOS.
const MAX_LOGOS = 200;
const HASH = /^[0-9a-f]{10}$/;
const EXT = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/bmp": "bmp" };
const MIME = Object.fromEntries(Object.entries(EXT).map(([m, e]) => [e, m]));

export default function create(ctx) {
  const skip = new Set((ctx.config.skipApps || ["Discord"]).map((a) => a.toLowerCase()));
  const logos = new Map(); // app -> hash of its current logo
  const logoDir = path.join(secretsDir(), "logos");

  function logoFile(hash) {
    for (const ext of Object.values(EXT)) {
      const f = path.join(logoDir, `${hash}.${ext}`);
      if (fs.existsSync(f)) return { file: f, mime: MIME[ext] };
    }
    return null;
  }

  function saveLogo(data, mime) {
    const hash = createHash("sha1").update(data).digest("hex").slice(0, 10);
    if (logoFile(hash)) return hash;
    try {
      fs.mkdirSync(logoDir, { recursive: true });
      fs.writeFileSync(path.join(logoDir, `${hash}.${EXT[mime] || "png"}`), data);
      const files = fs.readdirSync(logoDir).map((n) => ({ n, t: fs.statSync(path.join(logoDir, n)).mtimeMs }));
      if (files.length > MAX_LOGOS) {
        files.sort((a, b) => a.t - b.t);
        for (const f of files.slice(0, files.length - MAX_LOGOS)) fs.rmSync(path.join(logoDir, f.n), { force: true });
      }
    } catch (err) {
      diag(`logo not saved: ${err.message}`);
    }
    return hash;
  }
  let child = null;
  let stopped = false;
  let restartDelay = 3000;

  const logFile = path.join(ctx.root, "logs", "winnotify.log");
  function diag(msg) {
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      try {
        if (fs.statSync(logFile).size > 200 * 1024) fs.renameSync(logFile, logFile + ".old");
      } catch {
        /* none */
      }
      fs.appendFileSync(logFile, `${new Date().toISOString()} ${msg}\n`);
    } catch {
      /* ignore */
    }
  }

  // GET /api/winnotify/logo?h=<hash> (older links also carry &app=..., which is ignored)
  ctx.route(async (sub, _req, res, url) => {
    const h = url.searchParams.get("h") || "";
    const l = sub === "/logo" && HASH.test(h) ? logoFile(h) : null;
    if (!l) return res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": l.mime, "Cache-Control": "max-age=604800, immutable" });
    fs.createReadStream(l.file).on("error", () => res.end()).pipe(res);
  });

  function actionFor(app) {
    // Claude Desktop: documented link; without a chat id it opens the recent chats
    if (/^claude$/i.test(app)) return { action: "openClaude", params: {} };
    return null;
  }

  function launch() {
    if (stopped) return;
    if (process.platform !== "win32") {
      ctx.publish({ available: false, error: "Nur unter Windows verfügbar." });
      return;
    }
    const script = path.join(ctx.root, "modules", "winnotify", "winnotify-helper.ps1");
    child = spawn(POWERSHELL, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, "-PollMs", String(ctx.config.pollMs || 1500)], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    diag("helper started");
    readline.createInterface({ input: child.stdout }).on("line", (line) => {
      let m;
      try {
        m = JSON.parse(line);
      } catch {
        return;
      }
      if (m.type === "ready") {
        restartDelay = 3000;
        diag(`ready, ${m.existing} existing notifications skipped`);
        ctx.publish({ available: true });
      } else if (m.type === "logo" && m.data) {
        logos.set(m.app, saveLogo(Buffer.from(m.data, "base64"), m.mime || "image/png"));
      } else if (m.type === "notification") {
        if (skip.has(String(m.app || "").toLowerCase())) return;
        if (/^windows powershell$/i.test(String(m.app || ""))) return; // EdgeDeck's own timer alarm
        diag(`notification from ${m.app}`); // app name only, no content
        const logo = logos.get(m.app);
        ctx.notify({
          app: m.app,
          title: m.title || m.app,
          body: m.body || "",
          icon: logo ? `/api/winnotify/logo?h=${logo}` : null,
          action: actionFor(m.app),
        });
      } else if (m.type === "log" || m.type === "error") {
        diag(`${m.type}: ${m.message}`);
        if (m.type === "error") ctx.publish({ available: false, error: m.message });
      }
    });
    child.stderr.on("data", (d) => diag(`stderr: ${String(d).trim().slice(0, 400)}`));
    child.on("exit", (code) => {
      child = null;
      if (stopped) return;
      diag(`helper exited (${code}), restart in ${restartDelay} ms`);
      setTimeout(launch, restartDelay);
      restartDelay = Math.min(restartDelay * 2, 120000);
    });
  }

  return {
    async start() {
      launch();
    },
    async stop() {
      stopped = true;
      child?.stdin.end();
      child?.kill();
    },
    async command(action) {
      if (action === "openClaude") {
        if (process.platform !== "win32") throw new Error("Nur unter Windows verfügbar.");
        const { execFile } = await import("node:child_process");
        execFile(CMD, ["/c", "start", "", "claude://claude.ai/chat/"], { windowsHide: true });
        return { ok: true };
      }
      throw new Error(`Unbekannte Aktion ${action}`);
    },
  };
}
