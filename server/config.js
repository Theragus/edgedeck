// Three config files:
//  - edgedeck.config.json in the project folder: non-secret settings (port, modules, paths).
//    Safe to edit, safe for Claude to see.
//  - edgedeck.local.json next to it (optional, ignored by Git): personal values such as the weather
//    location. Same structure, only the values that differ; they win over edgedeck.config.json.
//  - secrets.json OUTSIDE the project folder (%APPDATA%\edgedeck\secrets.json): Discord client
//    secret and OAuth tokens. Kept out of the folder that gets edited/shared.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const DEFAULT_CONFIG = {
  port: 47800,
  modules: ["weather", "discord", "media", "claude", "steam", "winnotify", "phone", "timer"],
  weather: { location: "Berlin", countryCode: "DE", latitude: null, longitude: null, refreshMinutes: 10 },
  discord: { notifications: true },
  media: { pollMs: 700 },
  steam: { pollMs: 2000, steamPath: "" },
  winnotify: { pollMs: 1500, skipApps: ["Discord"] },
  phone: { pollSeconds: 30, name: "" },
};

const isObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);

// values of b win; objects (module settings) are merged, everything else is replaced
function mergeConfig(a, b) {
  const out = { ...a };
  for (const [key, value] of Object.entries(b)) out[key] = isObject(value) && isObject(a[key]) ? { ...a[key], ...value } : value;
  return out;
}

export function loadConfig() {
  const file = path.join(ROOT, "edgedeck.config.json");
  let data = {};
  try {
    data = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    fs.writeFileSync(file, JSON.stringify(DEFAULT_CONFIG, null, 2));
  }
  const localFile = path.join(ROOT, "edgedeck.local.json");
  let local = {};
  if (fs.existsSync(localFile)) {
    try {
      local = JSON.parse(fs.readFileSync(localFile, "utf8"));
    } catch (err) {
      console.error(`edgedeck.local.json ignored: ${err.message}`);
    }
  }
  data = mergeConfig(data, local);
  const cfg = { ...DEFAULT_CONFIG, ...data };
  for (const key of Object.keys(DEFAULT_CONFIG)) {
    if (DEFAULT_CONFIG[key] && typeof DEFAULT_CONFIG[key] === "object" && !Array.isArray(DEFAULT_CONFIG[key])) cfg[key] = { ...DEFAULT_CONFIG[key], ...(data[key] || {}) };
  }
  return cfg;
}

export function secretsDir() {
  if (process.env.EDGEDECK_SECRETS_DIR) return process.env.EDGEDECK_SECRETS_DIR;
  const base = process.platform === "win32"
    ? process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming")
    : process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  return path.join(base, "edgedeck");
}

export function loadSecrets() {
  try {
    return JSON.parse(fs.readFileSync(path.join(secretsDir(), "secrets.json"), "utf8"));
  } catch {
    return {};
  }
}

export function saveSecrets(secrets) {
  fs.mkdirSync(secretsDir(), { recursive: true });
  fs.writeFileSync(path.join(secretsDir(), "secrets.json"), JSON.stringify(secrets, null, 2), { mode: 0o600 });
}
