// Discord module: voice channel, members, mute/deafen, volumes, channel switching, notifications.
// Uses Discord's local RPC (desktop app must be running). Credentials live in secrets.json.

import fs from "node:fs";
import path from "node:path";
import { DiscordClient } from "./discord-client.js";

export default function create(ctx) {
  const s = ctx.secrets;
  // diagnostics for remote debugging: <project>/logs/discord.log (no message contents)
  const logFile = path.join(ctx.root, "logs", "discord.log");
  const diag = (level, msg) => {
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      try {
        if (fs.statSync(logFile).size > 200 * 1024) fs.renameSync(logFile, logFile + ".old");
      } catch {
        /* none */
      }
      fs.appendFileSync(logFile, `${new Date().toISOString()} ${level} ${msg}\n`);
    } catch {
      /* ignore */
    }
  };
  const log = {
    info: (m) => { ctx.log.info(m); diag("INFO", m); },
    warn: (m) => { ctx.log.warn(m); diag("WARN", m); },
  };
  let client = null;
  let lastStatus = null;
  const recent = [];

  const setupState = {
    discord: "setup",
    error: "Einmalig setup-discord.cmd ausführen und Client-ID und Secret deiner Discord-App eingeben.",
  };

  let setupTimer = null;

  return {
    async start() {
      if (!s.clientId || !s.clientSecret) {
        ctx.publish(setupState);
        // wait for setup-discord.cmd to write the credentials, then start without a server restart
        setupTimer = setInterval(() => {
          const fresh = ctx.readSecrets();
          if (fresh.clientId && fresh.clientSecret) {
            clearInterval(setupTimer);
            Object.assign(s, fresh);
            this.start();
          }
        }, 3000);
        return;
      }
      const cfg = {
        clientId: s.clientId,
        clientSecret: s.clientSecret,
        redirectUri: s.redirectUri || "http://localhost",
        notifications: ctx.config.notifications !== false,
        auth: s.auth || null,
      };
      client = new DiscordClient(cfg, log, (c) => ctx.saveSecrets({ ...s, auth: c.auth }));
      client.on("state", (st) => {
        if (st.discord !== lastStatus) {
          lastStatus = st.discord;
          diag("STATE", `${st.discord}${st.error ? " - " + st.error : ""}`);
        }
      });
      client.on("state", (state) => ctx.publish(state));
      client.on("notification", (n) => {
        recent.unshift(n);
        recent.length = Math.min(recent.length, 20);
        ctx.notify({
          title: n.title || "Discord",
          body: n.body || "",
          icon: n.iconUrl,
          action: n.channelId ? { action: "openTextChannel", params: { channelId: n.channelId } } : null,
        });
      });
      client.start();
    },
    async stop() {
      clearInterval(setupTimer);
      client?.stop();
    },
    async command(action, params) {
      if (action === "recentNotifications") return { notifications: recent };
      if (!client) throw new Error("Discord is not set up");
      return client.command(action, params);
    },
  };
}
