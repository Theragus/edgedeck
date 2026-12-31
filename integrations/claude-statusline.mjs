#!/usr/bin/env node
// Claude Code status line for EdgeDeck.
// Claude Code pipes session data (JSON) into this script on every update. For Pro, Max and Ultra plans
// it contains rate_limits.five_hour / seven_day (used_percentage 0-100, resets_at in Unix seconds).
// This script copies those two values to %APPDATA%\edgedeck\claude-usage.json for the Claude widget
// and prints a short status line. Setup: see README.md ("Claude usage limits").

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir =
  process.env.EDGEDECK_SECRETS_DIR ||
  path.join(process.platform === "win32" ? process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming") : process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "edgedeck");
const file = path.join(dir, "claude-usage.json");

let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => (raw += c));
process.stdin.on("end", () => {
  let data = {};
  try {
    data = JSON.parse(raw || "{}");
  } catch {
    /* not JSON: still print something */
  }
  const window = (w) =>
    w && Number.isFinite(Number(w.used_percentage)) ? { used_percentage: Number(w.used_percentage), resets_at: Number(w.resets_at) || null } : null;
  const five = window(data.rate_limits?.five_hour);
  const week = window(data.rate_limits?.seven_day);

  if (five || week) {
    // keep the last known value of a window Claude Code did not send this time
    let prev = {};
    try {
      prev = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      prev = {};
    }
    const next = { five_hour: five || prev.five_hour || null, seven_day: week || prev.seven_day || null };
    const changed = JSON.stringify(next) !== JSON.stringify({ five_hour: prev.five_hour || null, seven_day: prev.seven_day || null });
    // the status line runs often: write on changes, otherwise once a minute ("Stand" in the widget)
    if (changed || !(Date.now() - Number(prev.updatedAt) < 60000)) {
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(file, JSON.stringify({ ...next, updatedAt: Date.now() }));
      } catch {
        /* never break the status line */
      }
    }
  }

  const parts = [];
  if (data.model?.display_name) parts.push(data.model.display_name);
  if (five) parts.push(`5h ${Math.round(five.used_percentage)}%`);
  if (week) parts.push(`Woche ${Math.round(week.used_percentage)}%`);
  process.stdout.write(parts.join(" · ") || "Claude Code");
});
