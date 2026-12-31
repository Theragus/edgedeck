// Phone module: the paired smartphone over Bluetooth - name, connected or not, battery level.
// Phone Link offers no interface for other apps, so this reads what Windows knows about the phone
// (see phone-helper.ps1). Config "phone.name": pick one phone if several are paired.
// Diagnostics: logs/phone.log (phone name, connected, battery - nothing else).

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { CMD, POWERSHELL } from "../../server/winpaths.js";

export default function create(ctx) {
  let child = null;
  let stopped = false;
  let restartDelay = 5000;
  let lastLog = "";

  const logFile = path.join(ctx.root, "logs", "phone.log");
  function diag(msg) {
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      try {
        if (fs.statSync(logFile).size > 100 * 1024) fs.renameSync(logFile, logFile + ".old");
      } catch {
        /* none */
      }
      fs.appendFileSync(logFile, `${new Date().toISOString()} ${msg}\n`);
    } catch {
      /* ignore */
    }
  }

  function pick(phones) {
    const want = String(ctx.config.name || "").toLowerCase();
    const named = want && phones.find((p) => String(p.name).toLowerCase().includes(want));
    return named || phones.find((p) => p.connected) || phones[0] || null;
  }

  function launch() {
    if (stopped) return;
    if (process.platform !== "win32" && !process.env.EDGEDECK_PHONE_HELPER) {
      ctx.publish({ available: false, error: "Nur unter Windows verfügbar." });
      return;
    }
    const [cmd, args] = process.env.EDGEDECK_PHONE_HELPER
      ? [process.env.EDGEDECK_PHONE_HELPER.split(" ")[0], process.env.EDGEDECK_PHONE_HELPER.split(" ").slice(1)]
      : [POWERSHELL, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(ctx.root, "modules", "phone", "phone-helper.ps1"), "-PollSeconds", String(ctx.config.pollSeconds || 30)]];
    child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    readline.createInterface({ input: child.stdout }).on("line", (line) => {
      let m;
      try {
        m = JSON.parse(line);
      } catch {
        return;
      }
      if (m.type === "state") {
        restartDelay = 5000;
        const phones = (Array.isArray(m.phones) ? m.phones : m.phones ? [m.phones] : []).map((p) => ({
          name: String(p.name || "Smartphone").slice(0, 60),
          connected: Boolean(p.connected),
          battery: Number.isFinite(Number(p.battery)) && p.battery !== null ? Math.max(0, Math.min(100, Number(p.battery))) : null,
        }));
        const phone = pick(phones);
        const summary = phone ? `${phone.name}: ${phone.connected ? "connected" : "not connected"}, battery ${phone.battery ?? "unknown"}` : "no paired phone found";
        if (summary !== lastLog) {
          lastLog = summary;
          diag(summary);
        }
        ctx.publish({ available: true, phone, count: phones.length, updatedAt: Date.now() });
      } else if (m.type === "log") {
        diag(m.message);
      }
    });
    child.stderr.on("data", (d) => diag(`stderr: ${String(d).trim().slice(0, 300)}`));
    child.on("exit", (code) => {
      child = null;
      if (stopped) return;
      diag(`helper exited (${code}), restart in ${restartDelay} ms`);
      setTimeout(launch, restartDelay);
      restartDelay = Math.min(restartDelay * 2, 300000);
    });
  }

  return {
    async start() {
      launch();
    },
    async stop() {
      stopped = true;
      child?.kill();
    },
    // Fixed action: open Phone Link (documented ms-phone: link) on the main screen
    async command(action) {
      if (action === "openPhoneLink") {
        if (process.platform !== "win32") throw new Error("Nur unter Windows verfügbar.");
        const { execFile } = await import("node:child_process");
        execFile(CMD, ["/c", "start", "", "ms-phone:"], { windowsHide: true });
        return { ok: true };
      }
      throw new Error(`Unbekannte Aktion ${action}`);
    },
  };
}
