// High-level Discord client: OAuth via local RPC, voice state tracking, commands.

import { EventEmitter } from "node:events";
import { DiscordIpc } from "./discord-ipc.js";
// persistence is injected by the module wrapper

const API = "https://discord.com/api/v10";
const CHANNEL_EVENTS = ["VOICE_STATE_CREATE", "VOICE_STATE_UPDATE", "VOICE_STATE_DELETE", "SPEAKING_START", "SPEAKING_STOP"];

function avatarUrl(user) {
  if (!user?.id) return null;
  if (user.avatar) return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128`;
  let index = 0;
  try {
    index = Number((BigInt(user.id) >> 22n) % 6n);
  } catch {
    /* keep 0 */
  }
  return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
}

function displayName(entry) {
  return entry.nick || entry.user?.global_name || entry.user?.username || "Unbekannt";
}

export class DiscordClient extends EventEmitter {
  constructor(cfg, log = console, persist = () => {}) {
    super();
    this.cfg = cfg;
    this.persist = persist;
    this.log = log;
    this.ipc = null;
    this.retryDelay = 5000;
    this.retryTimer = null;
    this.channelSeq = 0;
    this.subscribedChannelId = null;
    this.stopped = false;
    this.state = {
      discord: "offline",
      error: null,
      user: null,
      voice: null,
      connection: null,
      channel: null,
    };
    this.members = new Map();
    this.emitTimer = null;
  }

  get scopes() {
    const scopes = ["rpc", "identify", "rpc.voice.read", "rpc.voice.write"];
    if (this.cfg.notifications) scopes.push("rpc.notifications.read");
    return scopes;
  }

  snapshot() {
    const channel = this.state.channel
      ? { ...this.state.channel, members: [...this.members.values()].sort((a, b) => Number(b.isMe) - Number(a.isMe) || a.name.localeCompare(b.name)) }
      : null;
    return { ...this.state, channel };
  }

  changed() {
    if (this.emitTimer) return;
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null;
      this.emit("state", this.snapshot());
    }, 25);
  }

  setStatus(discord, error = null) {
    this.state.discord = discord;
    this.state.error = error;
    this.changed();
  }

  // ---------------------------------------------------------------- lifecycle

  start() {
    this.stopped = false;
    this.connect();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    this.ipc?.close();
  }

  scheduleRetry(delay = this.retryDelay) {
    if (this.stopped) return;
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => this.connect(), delay);
  }

  async connect() {
    clearTimeout(this.retryTimer);
    if (this.ipc?.connected) return;
    this.setStatus("connecting");
    const ipc = new DiscordIpc(this.cfg.clientId);
    this.ipc = ipc;
    try {
      await ipc.connect();
    } catch (err) {
      ipc.close(); // make sure nothing of the failed attempt stays open
      if (this.lastConnectError !== err.message) {
        this.lastConnectError = err.message;
        this.log.warn(`connect failed: ${err.message}`);
      }
      this.setStatus("offline", "Die Discord-Desktop-App läuft nicht.");
      this.scheduleRetry(5000);
      return;
    }
    this.lastConnectError = null;
    this.log.info("connected to Discord IPC");
    ipc.on("dispatch", (evt, data) => this.onDispatch(evt, data));
    ipc.on("close", (reason) => {
      if (this.ipc !== ipc) return;
      this.log.info(`connection closed: ${reason}`);
      this.resetVoice();
      if (this.state.discord !== "error") this.setStatus("offline", "Verbindung zu Discord getrennt.");
      this.scheduleRetry(this.state.discord === "error" ? this.retryDelay : 5000);
    });

    try {
      await this.authenticate();
      this.retryDelay = 5000;
      await this.afterLogin();
      this.setStatus("ready");
    } catch (err) {
      this.log.warn(`login failed: ${err.message}`);
      this.retryDelay = Math.min(this.retryDelay * 2, 10 * 60 * 1000);
      this.setStatus("error", `Anmeldung fehlgeschlagen: ${err.message}`);
      ipc.close();
    }
  }

  resetVoice() {
    this.state.voice = null;
    this.state.channel = null;
    this.state.connection = null;
    this.subscribedChannelId = null;
    this.members.clear();
  }

  // ---------------------------------------------------------------- OAuth

  async tokenRequest(params) {
    const body = new URLSearchParams({
      client_id: this.cfg.clientId,
      client_secret: this.cfg.clientSecret,
      ...params,
    });
    const res = await fetch(`${API}/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`token endpoint ${res.status}: ${json.error_description || json.error || "unknown error"}`);
    this.cfg.auth = {
      accessToken: json.access_token,
      refreshToken: json.refresh_token,
      expiresAt: Date.now() + (json.expires_in || 0) * 1000,
      scopes: String(json.scope || "").split(" ").filter(Boolean),
    };
    this.persist(this.cfg);
    return this.cfg.auth.accessToken;
  }

  hasAllScopes() {
    const have = new Set(this.cfg.auth?.scopes || []);
    return this.scopes.every((s) => have.has(s));
  }

  async authenticate() {
    const auth = this.cfg.auth;
    if (auth?.accessToken && this.hasAllScopes()) {
      if (auth.expiresAt > Date.now() + 60_000) {
        try {
          return await this.sendAuthenticate(auth.accessToken);
        } catch (err) {
          this.log.info(`stored token rejected (${err.message}), refreshing`);
        }
      }
      if (auth.refreshToken) {
        try {
          const token = await this.tokenRequest({ grant_type: "refresh_token", refresh_token: auth.refreshToken });
          return await this.sendAuthenticate(token);
        } catch (err) {
          this.log.info(`refresh failed (${err.message}), asking for a new authorization`);
        }
      }
    }
    this.setStatus("authorizing", "Im Discord-Fenster auf „Autorisieren“ klicken.");
    const { code } = await this.ipc.request(
      "AUTHORIZE",
      { client_id: this.cfg.clientId, scopes: this.scopes },
      undefined,
      180_000,
    );
    const token = await this.tokenRequest({
      grant_type: "authorization_code",
      code,
      redirect_uri: this.cfg.redirectUri,
    });
    return this.sendAuthenticate(token);
  }

  async sendAuthenticate(accessToken) {
    const data = await this.ipc.request("AUTHENTICATE", { access_token: accessToken });
    this.state.user = {
      id: data.user.id,
      name: data.user.global_name || data.user.username,
      avatarUrl: avatarUrl(data.user),
    };
    this.log.info(`authenticated as ${this.state.user.name}`);
    return data;
  }

  // ---------------------------------------------------------------- after login

  async afterLogin() {
    this.applyVoiceSettings(await this.ipc.request("GET_VOICE_SETTINGS"));
    await this.ipc.subscribe("VOICE_SETTINGS_UPDATE");
    await this.ipc.subscribe("VOICE_CHANNEL_SELECT");
    await this.ipc.subscribe("VOICE_CONNECTION_STATUS");
    if (this.cfg.notifications) {
      try {
        await this.ipc.subscribe("NOTIFICATION_CREATE");
      } catch (err) {
        this.log.warn(`notifications unavailable: ${err.message}`);
      }
    }
    await this.loadSelectedChannel();
  }

  applyVoiceSettings(data) {
    if (!data) return;
    this.state.voice = {
      mute: Boolean(data.mute),
      deaf: Boolean(data.deaf),
      inputVolume: Math.round(data.input?.volume ?? 100),
      outputVolume: Math.round(data.output?.volume ?? 100),
      mode: data.mode?.type || null,
    };
    this.changed();
  }

  async loadSelectedChannel() {
    const seq = ++this.channelSeq;
    const channel = await this.ipc.request("GET_SELECTED_VOICE_CHANNEL");
    if (seq !== this.channelSeq) return;

    if (this.subscribedChannelId && this.subscribedChannelId !== channel?.id) {
      const old = this.subscribedChannelId;
      this.subscribedChannelId = null;
      await Promise.allSettled(CHANNEL_EVENTS.map((evt) => this.ipc.unsubscribe(evt, { channel_id: old })));
    }

    this.members.clear();
    if (!channel) {
      this.state.channel = null;
      this.changed();
      return;
    }

    let guildName = null;
    let guildIcon = null;
    if (channel.guild_id) {
      try {
        const guild = await this.ipc.request("GET_GUILD", { guild_id: channel.guild_id });
        guildName = guild?.name || null;
        guildIcon = guild?.icon_url || null;
      } catch {
        /* optional */
      }
    }
    if (seq !== this.channelSeq) return;

    this.state.channel = {
      id: channel.id,
      name: channel.name || (channel.type === 1 ? "Direktanruf" : channel.type === 3 ? "Gruppenanruf" : "Sprachkanal"),
      type: channel.type,
      guildId: channel.guild_id || null,
      guildName,
      guildIcon,
    };
    for (const vs of channel.voice_states || []) this.upsertMember(vs);

    if (this.subscribedChannelId !== channel.id) {
      for (const evt of CHANNEL_EVENTS) {
        try {
          await this.ipc.subscribe(evt, { channel_id: channel.id });
        } catch (err) {
          this.log.warn(`subscribe ${evt} failed: ${err.message}`);
        }
      }
      this.subscribedChannelId = channel.id;
    }
    this.changed();
  }

  upsertMember(entry) {
    const user = entry.user;
    if (!user?.id) return;
    const prev = this.members.get(user.id);
    const vs = entry.voice_state || {};
    this.members.set(user.id, {
      id: user.id,
      name: displayName(entry),
      avatarUrl: avatarUrl(user),
      isMe: user.id === this.state.user?.id,
      selfMute: Boolean(vs.self_mute),
      selfDeaf: Boolean(vs.self_deaf),
      serverMute: Boolean(vs.mute),
      serverDeaf: Boolean(vs.deaf),
      localMute: Boolean(entry.mute),
      volume: Math.round(entry.volume ?? prev?.volume ?? 100),
      speaking: prev?.speaking || false,
    });
    this.changed();
  }

  onDispatch(evt, data) {
    switch (evt) {
      case "VOICE_SETTINGS_UPDATE":
        this.applyVoiceSettings(data);
        break;
      case "VOICE_CHANNEL_SELECT":
        this.loadSelectedChannel().catch((err) => this.log.warn(`channel reload failed: ${err.message}`));
        break;
      case "VOICE_CONNECTION_STATUS":
        this.state.connection = { state: data?.state || null, ping: data?.last_ping ?? data?.average_ping ?? null };
        this.changed();
        break;
      case "VOICE_STATE_CREATE":
      case "VOICE_STATE_UPDATE":
        this.upsertMember(data);
        break;
      case "VOICE_STATE_DELETE":
        if (data?.user?.id) {
          this.members.delete(data.user.id);
          this.changed();
        }
        break;
      case "SPEAKING_START":
      case "SPEAKING_STOP": {
        const member = this.members.get(data?.user_id);
        if (member) {
          member.speaking = evt === "SPEAKING_START";
          this.changed();
        }
        break;
      }
      case "NOTIFICATION_CREATE":
        this.emit("notification", {
          channelId: data?.channel_id || null,
          title: data?.title || "Discord",
          body: data?.body || "",
          iconUrl: data?.icon_url || null,
          at: Date.now(),
        });
        break;
      default:
        break;
    }
  }

  // ---------------------------------------------------------------- commands from the widget

  requireReady() {
    if (this.state.discord !== "ready" || !this.ipc?.connected) throw new Error("Discord ist nicht verbunden.");
  }

  async command(action, params = {}) {
    if (action === "reauthorize") {
      this.cfg.auth = null;
      this.persist(this.cfg);
      this.retryDelay = 5000;
      this.ipc?.close();
      this.resetVoice();
      this.connect();
      return { ok: true };
    }
    this.requireReady();
    const voice = this.state.voice || {};
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number(v) || 0));
    switch (action) {
      case "toggleMute":
        return this.ipc.request("SET_VOICE_SETTINGS", { mute: !voice.mute });
      case "toggleDeaf":
        return this.ipc.request("SET_VOICE_SETTINGS", { deaf: !voice.deaf });
      case "setInputVolume":
        return this.ipc.request("SET_VOICE_SETTINGS", { input: { volume: clamp(params.value, 0, 100) } });
      case "setOutputVolume":
        return this.ipc.request("SET_VOICE_SETTINGS", { output: { volume: clamp(params.value, 0, 200) } });
      case "setUserVolume": {
        const res = await this.ipc.request("SET_USER_VOICE_SETTINGS", { user_id: String(params.userId), volume: clamp(params.value, 0, 200) });
        const m = this.members.get(String(params.userId));
        if (m && res?.volume !== undefined) {
          m.volume = Math.round(res.volume);
          this.changed();
        }
        return res;
      }
      case "toggleUserMute": {
        const m = this.members.get(String(params.userId));
        const res = await this.ipc.request("SET_USER_VOICE_SETTINGS", { user_id: String(params.userId), mute: !m?.localMute });
        if (m && res?.mute !== undefined) {
          m.localMute = Boolean(res.mute);
          this.changed();
        }
        return res;
      }
      case "openTextChannel":
        // documented RPC command: switches the Discord client to this text channel / DM
        return this.ipc.request("SELECT_TEXT_CHANNEL", { channel_id: String(params.channelId) });
      case "leave":
        return this.ipc.request("SELECT_VOICE_CHANNEL", { channel_id: null, force: true });
      case "join":
        // The tap on the widget is the user's explicit approval to move, so force is OK here.
        return this.ipc.request("SELECT_VOICE_CHANNEL", { channel_id: String(params.channelId), force: true });
      case "listGuilds": {
        const data = await this.ipc.request("GET_GUILDS");
        return { guilds: (data?.guilds || []).map((g) => ({ id: g.id, name: g.name, iconUrl: g.icon_url || null })) };
      }
      case "listChannels": {
        const data = await this.ipc.request("GET_CHANNELS", { guild_id: String(params.guildId) });
        const voiceTypes = new Set([2, 13]);
        return {
          guildId: String(params.guildId),
          channels: (data?.channels || []).filter((c) => voiceTypes.has(c.type)).map((c) => ({ id: c.id, name: c.name, type: c.type })),
        };
      }
      default:
        throw new Error(`Unknown action: ${action}`);
    }
  }
}
