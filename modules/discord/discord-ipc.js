// Low-level Discord RPC transport over the local IPC socket
// (Windows: \\?\pipe\discord-ipc-N, Linux/macOS: $XDG_RUNTIME_DIR/discord-ipc-N etc.).
// Frame = int32LE opcode + int32LE length + UTF-8 JSON payload.

import net from "node:net";
import path from "node:path";
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";

export const OP = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4 };

function candidatePaths() {
  const paths = [];
  for (let i = 0; i < 10; i += 1) {
    if (process.platform === "win32") {
      paths.push(`\\\\?\\pipe\\discord-ipc-${i}`);
    } else {
      const { XDG_RUNTIME_DIR, TMPDIR, TMP, TEMP } = process.env;
      const prefix = XDG_RUNTIME_DIR || TMPDIR || TMP || TEMP || "/tmp";
      paths.push(path.join(prefix.replace(/\/$/, ""), `discord-ipc-${i}`));
    }
  }
  return paths;
}

function tryConnect(ipcPath, timeoutMs = 1500) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(ipcPath);
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error("timeout"));
    }, timeoutMs);
    socket.once("connect", () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

export class DiscordIpc extends EventEmitter {
  constructor(clientId) {
    super();
    this.clientId = clientId;
    this.socket = null;
    this.buffer = Buffer.alloc(0);
    this.pending = new Map();
  }

  get connected() {
    return Boolean(this.socket && !this.socket.destroyed);
  }

  async connect() {
    let lastError;
    for (const ipcPath of candidatePaths()) {
      try {
        this.socket = await tryConnect(ipcPath);
        break;
      } catch (err) {
        lastError = err;
      }
    }
    if (!this.socket) throw new Error(`Discord IPC not reachable (${lastError?.code || lastError?.message})`);

    this.socket.on("data", (chunk) => this.onData(chunk));
    this.socket.on("close", () => this.onClose("socket closed"));
    this.socket.on("error", (err) => this.onClose(err.message));

    const ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Discord did not answer the handshake")), 10000);
      this.once("ready", (data) => {
        clearTimeout(timer);
        resolve(data);
      });
      this.once("close", (reason) => {
        clearTimeout(timer);
        reject(new Error(`Discord closed the connection: ${reason}`));
      });
    });
    this.send(OP.HANDSHAKE, { v: 1, client_id: this.clientId });
    try {
      return await ready;
    } catch (err) {
      // never keep a half-open pipe: the next attempt would think it is still connected and give up
      this.onClose("handshake failed");
      throw err;
    }
  }

  send(op, payload) {
    const json = Buffer.from(JSON.stringify(payload), "utf8");
    const header = Buffer.alloc(8);
    header.writeInt32LE(op, 0);
    header.writeInt32LE(json.length, 4);
    this.socket.write(Buffer.concat([header, json]));
  }

  onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= 8) {
      const op = this.buffer.readInt32LE(0);
      const len = this.buffer.readInt32LE(4);
      if (this.buffer.length < 8 + len) break;
      const body = this.buffer.subarray(8, 8 + len).toString("utf8");
      this.buffer = this.buffer.subarray(8 + len);
      let msg;
      try {
        msg = JSON.parse(body);
      } catch {
        continue;
      }
      this.onMessage(op, msg);
    }
  }

  onMessage(op, msg) {
    if (op === OP.PING) {
      this.send(OP.PONG, msg);
      return;
    }
    if (op === OP.CLOSE) {
      this.onClose(msg?.message || "closed by Discord");
      return;
    }
    if (msg.cmd === "DISPATCH" && msg.evt === "READY") {
      this.emit("ready", msg.data);
      return;
    }
    if (msg.nonce && this.pending.has(msg.nonce)) {
      const { resolve, reject, timer } = this.pending.get(msg.nonce);
      clearTimeout(timer);
      this.pending.delete(msg.nonce);
      if (msg.evt === "ERROR") {
        const err = new Error(msg.data?.message || "RPC error");
        err.code = msg.data?.code;
        reject(err);
      } else {
        resolve(msg.data);
      }
      return;
    }
    if (msg.cmd === "DISPATCH" && msg.evt) {
      this.emit("dispatch", msg.evt, msg.data);
    }
  }

  onClose(reason) {
    if (!this.socket) return;
    const socket = this.socket;
    this.socket = null;
    socket.destroy();
    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer);
      reject(new Error("Discord connection closed"));
    }
    this.pending.clear();
    this.buffer = Buffer.alloc(0);
    this.emit("close", reason);
  }

  request(cmd, args = {}, evt, timeoutMs = 15000) {
    if (!this.connected) return Promise.reject(new Error("Not connected to Discord"));
    const nonce = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(nonce);
        reject(new Error(`${cmd} timed out`));
      }, timeoutMs);
      this.pending.set(nonce, { resolve, reject, timer });
      const payload = { cmd, args, nonce };
      if (evt) payload.evt = evt;
      this.send(OP.FRAME, payload);
    });
  }

  subscribe(evt, args = {}) {
    return this.request("SUBSCRIBE", args, evt);
  }

  unsubscribe(evt, args = {}) {
    return this.request("UNSUBSCRIBE", args, evt);
  }

  close() {
    if (this.connected) {
      try {
        this.send(OP.CLOSE, {});
      } catch {
        /* ignore */
      }
    }
    this.onClose("closed by companion");
  }
}
