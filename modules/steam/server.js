// Steam module (read-only, local files, no login/API key):
//  - downloads: steamapps/appmanifest_<appid>.acf (BytesDownloaded/BytesToDownload, StateFlags)
//  - recently played: userdata/<accountid>/config/localconfig.vdf (LastPlayed, Playtime) of the
//    most recent login (config/loginusers.vdf), limited to installed games
//  - actions: start a recent game (steam://rungameid/<appid>), open Steam's download page
// Diagnostics for remote debugging: <project>/logs/steam.log

import fs from "node:fs/promises";
import fss from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { CMD, REG } from "../../server/winpaths.js";

// Steam EAppState bit flags
const F = {
  UpdateRequired: 2, FullyInstalled: 4, AppRunning: 64, UpdateRunning: 256, UpdatePaused: 512,
  UpdateStarted: 1024, Validating: 131072, AddingFiles: 262144, Preallocating: 524288,
  Downloading: 1048576, Staging: 2097152, Committing: 4194304,
};
const ACTIVE = F.UpdateRunning | F.UpdateStarted | F.Validating | F.AddingFiles | F.Preallocating | F.Downloading | F.Staging | F.Committing;
const STEAMID64_BASE = 76561197960265728n;
// tools/runtimes that are not games
const NOT_GAMES = /redistributable|steamworks common|proton|steam linux runtime|steamvr|soundtrack|dedicated server|wallpaper engine/i;
const NOT_GAME_IDS = new Set(["228980", "1070560", "1391110", "1628350", "250820"]);

// Minimal Valve KeyValues (VDF/ACF text) parser; keys are kept as-is
export function parseVdf(text) {
  const tokens = [];
  const re = /"((?:\\.|[^"\\])*)"|([{}])|\/\/[^\n]*/g;
  let m;
  while ((m = re.exec(text))) {
    if (m[1] !== undefined) tokens.push({ s: m[1].replace(/\\(.)/g, "$1") });
    else if (m[2]) tokens.push({ b: m[2] });
  }
  let i = 0;
  const obj = () => {
    const out = {};
    while (i < tokens.length) {
      const t = tokens[i++];
      if (t.b === "}") return out;
      const next = tokens[i++];
      if (!next) break;
      out[t.s] = next.b === "{" ? obj() : next.s;
    }
    return out;
  };
  return obj();
}
// case-insensitive child lookup (Valve files mix "apps"/"Apps" etc.)
const child = (o, key) => {
  if (!o || typeof o !== "object") return undefined;
  const k = Object.keys(o).find((x) => x.toLowerCase() === key.toLowerCase());
  return k === undefined ? undefined : o[k];
};

function regQuery(key, value) {
  return new Promise((resolve) => {
    execFile(REG, ["query", key, "/v", value], { windowsHide: true }, (err, stdout) => {
      if (err) return resolve(null);
      const m = new RegExp(`${value}\\s+REG_\\w+\\s+(.+)`, "i").exec(stdout);
      resolve(m ? m[1].trim() : null);
    });
  });
}

async function findSteam(configured) {
  if (configured) return path.normalize(configured);
  if (process.env.EDGEDECK_STEAM_PATH) return process.env.EDGEDECK_STEAM_PATH;
  if (process.platform === "win32") {
    const p = (await regQuery("HKCU\\Software\\Valve\\Steam", "SteamPath")) || (await regQuery("HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam", "InstallPath"));
    return p ? path.normalize(p) : "C:\\Program Files (x86)\\Steam";
  }
  return path.join(process.env.HOME || "", ".steam", "steam");
}

function statusOf(flags, downloaded, total) {
  if (flags & F.UpdatePaused) return "Pausiert";
  if (flags & F.Validating) return "Wird überprüft";
  if (flags & F.Preallocating) return "Speicher wird reserviert";
  if (flags & (F.Staging | F.Committing)) return "Wird installiert";
  if (flags & (F.Downloading | F.UpdateRunning | F.UpdateStarted)) return "Lädt herunter";
  if (flags & F.UpdateRequired) return total > 0 && downloaded > 0 ? "Pausiert" : "In Warteschlange";
  return "Wartet";
}
const ORDER = { "Lädt herunter": 0, "Wird installiert": 1, "Wird überprüft": 2, "Speicher wird reserviert": 3, Pausiert: 4, "In Warteschlange": 5, Wartet: 6 };

export default function create(ctx) {
  let steamPath = null;
  let timer = null;
  let recentTimer = null;
  const cache = new Map(); // file -> { mtimeMs, data }
  const speed = new Map(); // appid -> { bytes, at, bps }
  const active = new Map();
  const finished = [];
  let installed = new Map(); // appid -> name
  let recent = [];
  let lastError = null;

  const logFile = path.join(ctx.root, "logs", "steam.log");
  function diag(msg) {
    try {
      fss.mkdirSync(path.dirname(logFile), { recursive: true });
      try {
        if (fss.statSync(logFile).size > 200 * 1024) fss.renameSync(logFile, logFile + ".old");
      } catch {
        /* none yet */
      }
      fss.appendFileSync(logFile, `${new Date().toISOString()} ${msg}\n`);
    } catch {
      /* ignore */
    }
  }

  // ---------------------------------------------------------------- artwork: /api/steam/art/<appid>?type=hero|logo|header|capsule
  const ART = {
    hero: ["library_hero.jpg"],
    logo: ["logo.png"],
    header: ["header.jpg", "library_header.jpg"],
    capsule: ["library_600x900.jpg", "library_600x900_2x.jpg"],
  };
  async function findArt(appid, type) {
    const names = ART[type];
    const base = path.join(steamPath, "appcache", "librarycache");
    for (const n of names) {
      const f = path.join(base, `${appid}_${n}`);
      if (fss.existsSync(f)) return f;
    }
    // newer Steam: librarycache/<appid>/(<hash>/)<name>
    const walk = async (d, depth) => {
      let entries = [];
      try {
        entries = await fs.readdir(d, { withFileTypes: true });
      } catch {
        return null;
      }
      for (const n of names) if (entries.some((e) => e.isFile() && e.name.toLowerCase() === n)) return path.join(d, entries.find((e) => e.name.toLowerCase() === n).name);
      if (depth > 0) for (const e of entries) if (e.isDirectory()) {
        const hit = await walk(path.join(d, e.name), depth - 1);
        if (hit) return hit;
      }
      return null;
    };
    return walk(path.join(base, appid), 2);
  }

  ctx.route(async (sub, _req, res, url) => {
    const m = /^\/art\/(\d{1,10})$/.exec(sub);
    if (!m || !steamPath) return res.writeHead(404).end();
    const type = ART[url.searchParams.get("type")] ? url.searchParams.get("type") : "header";
    const file = await findArt(m[1], type);
    if (file) {
      res.writeHead(200, { "Content-Type": file.endsWith(".png") ? "image/png" : "image/jpeg", "Cache-Control": "max-age=86400" });
      return res.end(await fs.readFile(file));
    }
    res.writeHead(302, { Location: `https://cdn.cloudflare.steamstatic.com/steam/apps/${m[1]}/${ART[type][0]}` });
    res.end();
  });

  // ---------------------------------------------------------------- libraries + manifests
  async function libraries() {
    const libs = new Set([path.join(steamPath, "steamapps")]);
    try {
      const vdf = parseVdf(await fs.readFile(path.join(steamPath, "steamapps", "libraryfolders.vdf"), "utf8"));
      const root = child(vdf, "libraryfolders") || {};
      for (const entry of Object.values(root)) {
        const p = typeof entry === "string" ? entry : child(entry, "path");
        if (p) libs.add(path.join(path.normalize(p), "steamapps"));
      }
    } catch (err) {
      diag(`libraryfolders.vdf: ${err.message}`);
    }
    return [...libs];
  }

  async function readCached(file, parse) {
    const st = await fs.stat(file);
    const hit = cache.get(file);
    if (hit && hit.mtimeMs === st.mtimeMs) return hit.data;
    const data = parse(await fs.readFile(file, "utf8"));
    cache.set(file, { mtimeMs: st.mtimeMs, data });
    return data;
  }

  // ---------------------------------------------------------------- downloads (every 2 s)
  async function poll() {
    try {
      const now = Date.now();
      const downloads = [];
      const seen = new Set();
      const inst = new Map();
      for (const lib of await libraries()) {
        let names = [];
        try {
          names = (await fs.readdir(lib)).filter((n) => /^appmanifest_\d+\.acf$/i.test(n));
        } catch {
          continue;
        }
        for (const n of names) {
          let a;
          try {
            a = await readCached(path.join(lib, n), (t) => child(parseVdf(t), "AppState") || {});
          } catch {
            continue;
          }
          const appid = String(child(a, "appid") || n.match(/\d+/)[0]);
          const name = child(a, "name") || `App ${appid}`;
          const flags = Number(child(a, "StateFlags") || 0);
          if (flags & F.FullyInstalled) inst.set(appid, name);
          const total = Number(child(a, "BytesToDownload") || 0);
          const done = Number(child(a, "BytesDownloaded") || 0);
          const pending = total > 0 && done < total;
          if (!(flags & (ACTIVE | F.UpdatePaused | F.UpdateRequired)) && !pending) continue;
          if (NOT_GAMES.test(name) && !(flags & ACTIVE)) continue;
          seen.add(appid);

          let sp = speed.get(appid);
          if (!sp) speed.set(appid, (sp = { bytes: done, at: now, bps: 0 }));
          else if (done !== sp.bytes) {
            const inst2 = (done - sp.bytes) / Math.max(0.5, (now - sp.at) / 1000);
            sp.bps = sp.bps ? sp.bps * 0.6 + inst2 * 0.4 : inst2;
            sp.bytes = done;
            sp.at = now;
          } else if (now - sp.at > 20000) {
            sp.bps = 0;
          }
          const status = statusOf(flags, done, total);
          const bps = status === "Lädt herunter" ? Math.max(0, sp.bps) : 0;
          const entry = {
            appid,
            name,
            status,
            downloaded: done,
            total,
            percent: total > 0 ? Math.min(100, (done / total) * 100) : null,
            bytesPerSecond: Math.round(bps),
            etaSeconds: bps > 0 && total > done ? Math.round((total - done) / bps) : null,
          };
          downloads.push(entry);
          active.set(appid, entry);
        }
      }
      installed = inst;
      for (const [appid, entry] of active) {
        if (!seen.has(appid)) {
          active.delete(appid);
          speed.delete(appid);
          finished.unshift({ appid, name: entry.name, at: now });
          ctx.notify({ title: "Download fertig", body: entry.name, icon: `/api/steam/art/${appid}?type=header` });
        }
      }
      while (finished.length && (finished.length > 5 || now - finished[finished.length - 1].at > 30 * 60 * 1000)) finished.pop();
      downloads.sort((x, y) => ORDER[x.status] - ORDER[y.status] || x.name.localeCompare(y.name));
      lastError = null;
      publish(downloads);
    } catch (err) {
      lastError = err.message;
      diag(`poll: ${err.message}`);
      publish([]);
    }
  }

  // ---------------------------------------------------------------- recently played (every 60 s)
  async function loadRecent() {
    try {
      const users = child(parseVdf(await fs.readFile(path.join(steamPath, "config", "loginusers.vdf"), "utf8")), "users") || {};
      const ids = Object.keys(users);
      const id64 = ids.find((k) => child(users[k], "MostRecent") === "1") || ids[0];
      if (!id64) throw new Error("kein Steam-Benutzer in loginusers.vdf");
      const accountId = String(BigInt(id64) - STEAMID64_BASE);
      const file = path.join(steamPath, "userdata", accountId, "config", "localconfig.vdf");
      const cfg = await readCached(file, parseVdf);
      const apps = child(child(child(child(child(cfg, "UserLocalConfigStore"), "Software"), "Valve"), "Steam"), "apps") || {};
      const list = [];
      for (const [appid, v] of Object.entries(apps)) {
        const last = Number(child(v, "LastPlayed") || 0);
        if (!last || !installed.has(appid) || NOT_GAME_IDS.has(appid) || NOT_GAMES.test(installed.get(appid))) continue;
        list.push({ appid, name: installed.get(appid), lastPlayed: last * 1000, playtimeMinutes: Number(child(v, "Playtime") || 0) });
      }
      list.sort((a, b) => b.lastPlayed - a.lastPlayed);
      const top = list.slice(0, 5);
      recent = top;
    } catch (err) {
      diag(`recent: ${err.message}`);
      recent = [];
    }
    publish(lastDownloads);
  }

  let lastDownloads = [];
  function publish(downloads) {
    lastDownloads = downloads;
    ctx.publish({ available: !lastError, error: lastError, steamPath, downloads, finished, recent, updatedAt: Date.now() });
  }

  return {
    async start() {
      steamPath = await findSteam(ctx.config.steamPath);
      if (!fss.existsSync(steamPath)) {
        lastError = `Steam nicht gefunden unter ${steamPath}`;
        diag(lastError);
        publish([]);
        return;
      }
      diag(`using Steam at ${steamPath}`);
      await poll();
      await loadRecent();
      timer = setInterval(poll, ctx.config.pollMs || 2000);
      recentTimer = setInterval(loadRecent, 60 * 1000);
    },
    async stop() {
      clearInterval(timer);
      clearInterval(recentTimer);
    },
    async command(action, params) {
      const open = (url) => {
        if (process.platform !== "win32") throw new Error("Nur unter Windows verfügbar.");
        execFile(CMD, ["/c", "start", "", url], { windowsHide: true });
      };
      if (action === "openDownloads") {
        open("steam://open/downloads");
        return { ok: true };
      }
      if (action === "launch") {
        const id = String(params.appid || "");
        // only games from the recent list may be started
        if (!recent.some((g) => g.appid === id)) throw new Error("Spiel nicht in der Liste.");
        diag(`launch ${id}`);
        open(`steam://rungameid/${id}`);
        return { ok: true };
      }
      throw new Error(`Unbekannte Aktion ${action}`);
    },
  };
}
