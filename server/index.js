#!/usr/bin/env node
// EdgeDeck - local dashboard server for the CORSAIR XENEON EDGE (or any screen).
//
//   node server/index.js                  run (start.cmd adds --watch so server code reloads itself)
//   node server/index.js --setup-discord  enter Discord client id / secret
//
// Security model: listens on 127.0.0.1 only; HTTP requests must carry Host 127.0.0.1:<port> or
// localhost:<port> (blocks DNS rebinding); WebSocket connections must come from the dashboard's
// own origin (blocks other websites in your browser). Modules only expose fixed actions.

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { execFile } from "node:child_process";
import { WebSocketServer } from "ws";
import { ROOT, loadConfig, loadSecrets, saveSecrets, secretsDir } from "./config.js";
import { createLayoutStore } from "./layout.js";
import { SHUTDOWN, POWERSHELL } from "./winpaths.js";

const cfg = loadConfig();
const secrets = loadSecrets();
const PORT = Number(process.env.EDGEDECK_PORT || cfg.port);
const WEB = path.join(ROOT, "web");
const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const ALLOWED_ORIGINS = new Set([`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`]);

const log = {
  info: (m) => console.log(`${new Date().toLocaleTimeString("de-DE")} ${m}`),
  warn: (m) => console.warn(`${new Date().toLocaleTimeString("de-DE")} WARN ${m}`),
};

// Unexpected errors: write them next to the other module logs (project folder, readable by Claude)
// and keep the dashboard running instead of dying until the next file change.
const ERROR_LOG = path.join(ROOT, "logs", "server-errors.log");
function logError(kind, err) {
  const text = `${new Date().toISOString()} ${kind}: ${(err && err.stack) || err}\n`;
  console.error(text);
  try {
    fs.mkdirSync(path.dirname(ERROR_LOG), { recursive: true });
    try {
      if (fs.statSync(ERROR_LOG).size > 200 * 1024) fs.renameSync(ERROR_LOG, ERROR_LOG + ".old");
    } catch {
      /* none yet */
    }
    fs.appendFileSync(ERROR_LOG, text);
  } catch {
    /* ignore */
  }
}
process.on("uncaughtException", (err) => logError("uncaughtException", err));
process.on("unhandledRejection", (err) => logError("unhandledRejection", err));

// ---------------------------------------------------------------- one-time setup

if (process.argv.includes("--setup-discord")) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const d = secrets.discord || {};
  console.log("\nDiscord app values: https://discord.com/developers/applications -> your app -> OAuth2");
  console.log("Also add the redirect http://localhost under OAuth2 -> Redirects.\n");
  const id = (await rl.question(`Client ID${d.clientId ? ` [${d.clientId}]` : ""}: `)).trim();
  const secret = (await rl.question(`Client Secret${d.clientSecret ? " [keep current]" : ""}: `)).trim();
  rl.close();
  secrets.discord = { ...d, clientId: id || d.clientId, clientSecret: secret || d.clientSecret, auth: null };
  saveSecrets(secrets);
  console.log("Saved. Start EdgeDeck normally now.");
  process.exit(0);
}

// ---------------------------------------------------------------- websocket hub

const clients = new Set();
const moduleStates = new Map();
const send = (ws, msg) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(msg));
const broadcast = (msg) => {
  const raw = JSON.stringify(msg);
  for (const ws of clients) if (ws.readyState === ws.OPEN) ws.send(raw);
};

// ---------------------------------------------------------------- notifications (shared by all modules)
// Kept outside the project folder (may contain Discord message text): %APPDATA%\edgedeck\notifications.json
const NOTIFY_FILE = path.join(secretsDir(), "notifications.json");
let notifications = [];
let notifyMuted = {}; // source -> true (switched off in the bell list)
try {
  const saved = JSON.parse(fs.readFileSync(NOTIFY_FILE, "utf8"));
  notifications = Array.isArray(saved) ? saved : saved.list || [];
  notifyMuted = (!Array.isArray(saved) && saved.muted) || {};
} catch {
  notifications = [];
}
let notifySave = null;
function saveNotifications() {
  clearTimeout(notifySave);
  notifySave = setTimeout(() => {
    try {
      fs.mkdirSync(path.dirname(NOTIFY_FILE), { recursive: true });
      fs.writeFileSync(NOTIFY_FILE, JSON.stringify({ list: notifications, muted: notifyMuted }));
    } catch {
      /* ignore */
    }
  }, 500);
}
function notify(source, n) {
  if (notifyMuted[source]) return null;
  const item = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    source,
    app: n.app ? String(n.app).slice(0, 80) : null, // e.g. the Windows app that sent it
    time: Date.now(),
    read: false,
    title: String(n.title || "").slice(0, 200),
    body: String(n.body || "").slice(0, 1000),
    icon: n.icon ? String(n.icon) : null,
    action: n.action || null, // { action, params } -> command of the same module, or { ui: "..." }
  };
  notifications.unshift(item);
  notifications = notifications.slice(0, 50);
  saveNotifications();
  broadcast({ type: "notify", notification: item });
  return item;
}
const notifyModule = {
  async command(action, params) {
    if (action === "markAllRead") notifications.forEach((n) => (n.read = true));
    else if (action === "markRead") notifications.forEach((n) => n.id === params.id && (n.read = true));
    else if (action === "remove") notifications = notifications.filter((n) => n.id !== params.id);
    else if (action === "clear") notifications = [];
    else if (action === "setMuted") notifyMuted[String(params.source)] = Boolean(params.muted);
    else throw new Error(`Unbekannte Aktion ${action}`);
    saveNotifications();
    broadcast({ type: "notifications", list: notifications, muted: notifyMuted });
    return { ok: true };
  },
};

// ---------------------------------------------------------------- modules

// Built-in system actions (only reachable from the dashboard page itself, see the WebSocket origin check)
let shutdownAt = null;
let shutdownKind = "shutdown"; // or "restart"
const systemModule = {
  async command(action, params) {
    if (process.platform !== "win32") throw new Error("Nur unter Windows verfügbar.");
    if (action === "shutdown" || action === "restart") {
      if (params.confirm !== true) throw new Error("Bestätigung fehlt.");
      const seconds = 10;
      const restart = action === "restart";
      await new Promise((resolve, reject) =>
        execFile(SHUTDOWN, [restart ? "/r" : "/s", "/t", String(seconds), "/c", restart ? "EdgeDeck: Der PC wird neu gestartet." : "EdgeDeck: Der PC wird heruntergefahren."], { windowsHide: true }, (err) =>
          err ? reject(err) : resolve(),
        ),
      );
      shutdownAt = Date.now() + seconds * 1000;
      shutdownKind = action;
      log.info(`${action} requested from the dashboard`);
      broadcast({ type: "shutdown", at: shutdownAt, kind: shutdownKind });
      return { ok: true, at: shutdownAt, kind: shutdownKind };
    }
    if (action === "cancelShutdown") {
      await new Promise((resolve) => execFile(SHUTDOWN, ["/a"], { windowsHide: true }, () => resolve()));
      shutdownAt = null;
      log.info("shutdown cancelled from the dashboard");
      broadcast({ type: "shutdown", at: null });
      return { ok: true };
    }
    throw new Error(`Unbekannte Aktion ${action}`);
  },
};

// Layout from the on-screen editor (layout.json in the project folder)
const layoutStore = createLayoutStore(ROOT, log);
let layout = layoutStore.read();
const layoutWatch = layoutStore.watch((next) => {
  layout = next;
  log.info("layout.json changed on disk -> dashboards updated");
  broadcast({ type: "layout", layout });
});
const layoutModule = {
  async command(action, params) {
    if (action === "save") layout = layoutStore.write(params.layout);
    else if (action === "reset") {
      layoutStore.reset();
      layout = null;
    } else throw new Error(`Unbekannte Aktion ${action}`);
    layoutWatch.remember(layout);
    log.info(action === "save" ? `layout saved (${layout.pages.length} pages)` : "layout reset to default");
    broadcast({ type: "layout", layout });
    return { ok: true, layout };
  },
};

// Icons of installed apps (Discord, Steam, Claude, Windows Settings) for the notification list.
// Read once per start by server/appicons.ps1; requests wait for it, missing icons answer 404.
const appIcons = new Map();
const appIconsReady = new Promise((resolve) => {
  if (process.platform !== "win32") return resolve();
  const script = path.join(ROOT, "server", "appicons.ps1");
  execFile(POWERSHELL, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script], { windowsHide: true, timeout: 30000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
    if (err) log.warn(`app icons: ${err.message}`);
    for (const line of String(stdout || "").split(/\r?\n/)) {
      try {
        const m = JSON.parse(line);
        if (/^[a-z]+$/.test(m.key) && m.data) appIcons.set(m.key, { mime: m.mime || "image/png", data: Buffer.from(m.data, "base64") });
      } catch {
        /* not a JSON line */
      }
    }
    const summary = `${new Date().toISOString()} found: ${[...appIcons.keys()].join(", ") || "none"}${err ? ` (error: ${err.message})` : ""}\n`;
    log.info(`app icons: ${summary.trim()}`);
    try {
      fs.mkdirSync(path.join(ROOT, "logs"), { recursive: true });
      fs.writeFileSync(path.join(ROOT, "logs", "appicons.log"), summary);
    } catch {
      /* ignore */
    }
    resolve();
  });
});

const modules = new Map([["notify", notifyModule], ["system", systemModule], ["layout", layoutModule]]);
const httpRoutes = new Map();

for (const id of cfg.modules) {
  try {
    const { default: create } = await import(`../modules/${id}/server.js`);
    const ctx = {
      id,
      config: cfg[id] || {},
      root: ROOT,
      log: { info: (m) => log.info(`[${id}] ${m}`), warn: (m) => log.warn(`[${id}] ${m}`) },
      secrets: secrets[id] || {},
      readSecrets: () => loadSecrets()[id] || {},
      saveSecrets: (value) => {
        secrets[id] = value;
        saveSecrets(secrets);
      },
      publish: (state) => {
        moduleStates.set(id, state);
        broadcast({ type: "state", module: id, state });
      },
      emit: (event, data) => broadcast({ type: "event", module: id, event, data }),
      notify: (n) => notify(id, n),
      route: (handler) => httpRoutes.set(id, handler),
    };
    const mod = create(ctx);
    modules.set(id, mod);
    await mod.start();
    log.info(`module ${id} started`);
  } catch (err) {
    log.warn(`module ${id} failed to start: ${err.stack || err.message}`);
    moduleStates.set(id, { error: `Module failed to start: ${err.message}` });
  }
}

// ---------------------------------------------------------------- http

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

const server = http.createServer(async (req, res) => {
  if (!ALLOWED_HOSTS.has(String(req.headers.host || "").toLowerCase())) {
    res.writeHead(421).end("Misdirected request");
    return;
  }
  const url = new URL(req.url, `http://${req.headers.host}`);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");

  // module HTTP routes: /api/<module>/...
  const api = /^\/api\/([a-z0-9-]+)(\/.*)?$/.exec(url.pathname);
  if (api) {
    const handler = httpRoutes.get(api[1]);
    if (!handler || req.method !== "GET") {
      res.writeHead(404).end();
      return;
    }
    try {
      await handler(api[2] || "/", req, res, url);
    } catch (err) {
      log.warn(`route ${url.pathname} failed: ${err.message}`);
      if (!res.headersSent) res.writeHead(500).end();
    }
    return;
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405).end();
    return;
  }
  const iconReq = /^\/app-icon\/([a-z]+)$/.exec(url.pathname);
  if (iconReq) {
    await appIconsReady;
    const icon = appIcons.get(iconReq[1]);
    if (!icon) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "Content-Type": icon.mime, "Cache-Control": "max-age=3600" });
    res.end(req.method === "HEAD" ? undefined : icon.data);
    return;
  }
  if (url.pathname === "/layout-data.js") {
    res.writeHead(200, { "Content-Type": TYPES[".js"] });
    res.end(req.method === "HEAD" ? undefined : `window.EDGE_LAYOUT = ${JSON.stringify(layout)};\n`);
    return;
  }
  let rel;
  try {
    rel = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (rel.endsWith("/")) rel += "index.html";
  const file = path.resolve(WEB, "." + rel);
  if (!file.startsWith(WEB + path.sep)) {
    res.writeHead(403).end();
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404).end("Not found");
      return;
    }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream" });
    res.end(req.method === "HEAD" ? undefined : data);
  });
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

server.on("upgrade", (req, socket, head) => {
  const host = String(req.headers.host || "").toLowerCase();
  const origin = String(req.headers.origin || "").toLowerCase();
  if (req.url !== "/ws" || !ALLOWED_HOSTS.has(host) || !ALLOWED_ORIGINS.has(origin)) {
    log.warn(`rejected websocket (host=${host}, origin=${origin || "none"})`);
    socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
});

wss.on("connection", (ws) => {
  clients.add(ws);
  send(ws, { type: "hello", modules: cfg.modules });
  send(ws, { type: "notifications", list: notifications, muted: notifyMuted });
  send(ws, { type: "layout", layout });
  if (shutdownAt && shutdownAt > Date.now()) send(ws, { type: "shutdown", at: shutdownAt, kind: shutdownKind });
  for (const [module, state] of moduleStates) send(ws, { type: "state", module, state });

  ws.on("message", async (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (msg.type !== "cmd") return;
    const mod = modules.get(msg.module);
    try {
      if (!mod?.command) throw new Error(`Unknown module ${msg.module}`);
      const result = await mod.command(String(msg.action), msg.params || {});
      send(ws, { type: "result", id: msg.id, ok: true, result: result ?? null });
    } catch (err) {
      send(ws, { type: "result", id: msg.id, ok: false, error: err.message });
    }
  });
  ws.on("close", () => clients.delete(ws));
  ws.on("error", () => {});
});

// ---------------------------------------------------------------- live reload of the web folder

let reloadTimer = null;
let reloadCssOnly = true;
try {
  const webWatcher = fs.watch(WEB, { recursive: true }, (_event, filename) => {
    if (!filename) return;
    if (!String(filename).endsWith(".css")) reloadCssOnly = false;
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => {
      broadcast({ type: reloadCssOnly ? "css" : "reload" });
      log.info(`web changed (${filename}) -> ${reloadCssOnly ? "css refresh" : "page reload"}`);
      reloadCssOnly = true;
    }, 150);
  });
  webWatcher.on("error", (err) => log.warn(`live reload watcher: ${err.message}`));
} catch (err) {
  log.warn(`live reload unavailable: ${err.message}`);
}

// After a quick restart (several files saved at once) the previous process may still hold the port
// for a moment: keep trying for a while instead of giving up.
let listenTries = 0;
const listen = () => server.listen(PORT, "127.0.0.1");
server.on("listening", () => {
  log.info(`EdgeDeck running on http://127.0.0.1:${PORT}  (modules: ${cfg.modules.join(", ")})`);
  if (listenTries) logError("info", `port ${PORT} was busy, listening after ${listenTries} retries`);
});
server.on("error", (err) => {
  if (err.code === "EADDRINUSE" && listenTries < 60) {
    listenTries++;
    setTimeout(listen, 1000);
    return;
  }
  logError("listen", err);
  process.exit(1);
});
listen();

const shutdown = async () => {
  for (const mod of modules.values()) {
    try {
      await mod.stop?.();
    } catch {
      /* ignore */
    }
  }
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
