// PC module: CPU and GPU load without extra software.
// CPU and RAM come from Node.js itself (os.cpus() times between two samples, os.freemem()).
// GPU (NVIDIA only) comes from nvidia-smi, which the NVIDIA driver installs in System32.
// No CPU temperature: Windows only offers it through a hardware driver (LibreHardwareMonitor, HWiNFO).
// Config "pc.pollMs" (default 2000). Diagnostics: logs/pc.log (start, GPU found or not - no values).

import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NVIDIA_SMI } from "../../server/winpaths.js";

const HISTORY = 30; // samples kept for the sparklines (30 x 2 s = 1 minute)
const GPU_FIELDS = ["name", "utilization.gpu", "temperature.gpu", "memory.used", "memory.total", "power.draw", "fan.speed"];

// nvidia-smi prints "[N/A]" or "[Not Supported]" for values a card does not report
function num(s) {
  const n = Number(String(s).trim());
  return Number.isFinite(n) ? n : null;
}

export default function create(ctx) {
  const pollMs = Math.max(1000, Number(ctx.config.pollMs) || 2000);
  let timer = null;
  let prev = null; // per-core cpu times of the last sample
  let gpuOk = null; // null = not tried yet, false = no NVIDIA card / nvidia-smi missing
  let gpuBusy = false;
  let gpu = null;
  const history = { cpu: [], gpu: [] };

  const logFile = path.join(ctx.root, "logs", "pc.log");
  function diag(msg) {
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      fs.appendFileSync(logFile, `${new Date().toISOString()} ${msg}\n`);
    } catch {
      /* ignore */
    }
  }

  // load of each core since the last call (0-100), plus the total
  function cpuLoad() {
    const now = os.cpus().map((c) => c.times);
    if (!prev || prev.length !== now.length) {
      prev = now;
      return null;
    }
    let busyAll = 0;
    let totalAll = 0;
    const cores = now.map((t, i) => {
      const p = prev[i];
      const idle = t.idle - p.idle;
      const total = t.user - p.user + (t.nice - p.nice) + (t.sys - p.sys) + (t.irq - p.irq) + idle;
      busyAll += total - idle;
      totalAll += total;
      return total > 0 ? Math.round(((total - idle) / total) * 100) : 0;
    });
    prev = now;
    return { total: totalAll > 0 ? Math.round((busyAll / totalAll) * 1000) / 10 : 0, cores };
  }

  function readGpu() {
    if (gpuOk === false || gpuBusy || process.platform !== "win32") return;
    gpuBusy = true;
    execFile(NVIDIA_SMI, [`--query-gpu=${GPU_FIELDS.join(",")}`, "--format=csv,noheader,nounits"], { windowsHide: true, timeout: 4000 }, (err, stdout) => {
      gpuBusy = false;
      const line = String(stdout || "").split(/\r?\n/)[0] || "";
      const v = line.split(",");
      if (err || v.length < GPU_FIELDS.length) {
        if (gpuOk === null) diag(`no NVIDIA GPU data (${err ? err.code || err.message : "unexpected output"}) - GPU part hidden`);
        gpuOk = gpuOk === null ? false : gpuOk; // first try failed: stop asking; later hiccups: keep trying
        gpu = null;
        return;
      }
      if (gpuOk === null) diag(`GPU found: ${v[0].trim()}`);
      gpuOk = true;
      gpu = {
        name: v[0].trim().replace(/^NVIDIA\s+/i, "").slice(0, 40),
        load: num(v[1]),
        temp: num(v[2]),
        memUsed: num(v[3]), // MiB
        memTotal: num(v[4]),
        power: num(v[5]), // W
        fan: num(v[6]), // %
      };
    });
  }

  function push(list, value) {
    list.push(value);
    if (list.length > HISTORY) list.shift();
  }

  function sample() {
    const cpu = cpuLoad();
    readGpu(); // answers within ~100 ms; the value lands in the next publish
    if (!cpu) return;
    push(history.cpu, cpu.total);
    push(history.gpu, gpu ? gpu.load : null);
    const total = os.totalmem();
    ctx.publish({
      available: true,
      cpu: { load: cpu.total, cores: cpu.cores, name: (os.cpus()[0]?.model || "").replace(/\s+/g, " ").trim() },
      ram: { used: total - os.freemem(), total },
      gpu,
      history,
      updatedAt: Date.now(),
    });
  }

  return {
    async start() {
      diag(`started, ${os.cpus().length} logical CPUs, every ${pollMs} ms`);
      cpuLoad();
      readGpu();
      timer = setInterval(sample, pollMs);
    },
    async stop() {
      clearInterval(timer);
    },
    async command(action) {
      throw new Error(`Unbekannte Aktion ${action}`);
    },
  };
}
