/**
 * Terminals on another computer (one running `octonote connect`), through the
 * API's relay. One WebSocket per host, opened on the first session — never
 * before the person has picked the host and started something. The first
 * frame is the bearer token (browsers can't set headers on a WebSocket),
 * then `attach`; the relay only pairs us with hosts of the same person.
 */
import { unwrapBaseResponse } from "@octonote/api-client";
import { Emitter, type TerminalBackend, type TerminalOpenOptions } from "./backend";
import {
  TERMINAL_INPUT_CHUNK,
  parseHostFrame,
  type BrowserFrame,
  type HostFrame,
  type TerminalHost,
} from "./protocol";

/** The bits of a browser WebSocket we use, so tests can hand in a fake. */
export interface SocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}

const OPEN = 1;
/** How long a host gets to answer `open` before we give up. */
const OPEN_TIMEOUT_MS = 15_000;

export interface RelayBackendOptions {
  /** The relay's ws(s):// address (see `relaySocketUrl`). */
  url: string;
  hostId: string;
  /** For messages: "Lost the connection to <hostName>". */
  hostName?: string;
  getToken: () => Promise<string | null>;
  createSocket?: (url: string) => SocketLike;
  newSessionId?: () => string;
  openTimeoutMs?: number;
}

interface Pending {
  resolve: (id: string) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class RelayBackend implements TerminalBackend {
  readonly kind = "relay" as const;
  private readonly data = new Emitter<[string, string]>();
  private readonly exit = new Emitter<[string, number]>();
  private readonly error = new Emitter<[string, string | undefined]>();
  private socket: SocketLike | null = null;
  private connecting: Promise<SocketLike> | null = null;
  private readonly pending = new Map<string, Pending>();
  private readonly sessions = new Set<string>();
  private disposed = false;

  constructor(private readonly opts: RelayBackendOptions) {}

  async open(opts: TerminalOpenOptions): Promise<string> {
    if (this.disposed) throw new Error("This terminal connection was closed.");
    const socket = await this.connect();
    const sessionId = (this.opts.newSessionId ?? defaultSessionId)();
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.delete(sessionId)) return;
        reject(new Error(`${this.hostLabel()} didn't answer. Is \`octonote connect\` still running?`));
        // The host may still open it later; tell it we've gone.
        this.send(socket, { type: "close", sessionId });
      }, this.opts.openTimeoutMs ?? OPEN_TIMEOUT_MS);
      this.pending.set(sessionId, { resolve, reject, timer });
      this.send(socket, {
        type: "open",
        sessionId,
        cols: opts.cols,
        rows: opts.rows,
        cwd: opts.cwd ?? null,
        command: opts.command ?? null,
        project: opts.project ?? null,
      });
    });
  }

  write(sessionId: string, data: string) {
    if (!this.sessions.has(sessionId) || !this.socket) return;
    // A big paste goes in several frames, each under the relay's 64 KB cap.
    for (let i = 0; i < data.length; i += TERMINAL_INPUT_CHUNK) {
      this.send(this.socket, { type: "input", sessionId, data: data.slice(i, i + TERMINAL_INPUT_CHUNK) });
    }
  }

  resize(sessionId: string, cols: number, rows: number) {
    if (!this.sessions.has(sessionId) || !this.socket) return;
    this.send(this.socket, { type: "resize", sessionId, cols, rows });
  }

  close(sessionId: string) {
    if (!this.sessions.delete(sessionId) || !this.socket) return;
    this.send(this.socket, { type: "close", sessionId });
  }

  onData(cb: (sessionId: string, data: string) => void) {
    return this.data.on(cb);
  }

  onExit(cb: (sessionId: string, code: number) => void) {
    return this.exit.on(cb);
  }

  onError(cb: (message: string, sessionId?: string) => void) {
    return this.error.on(cb);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    const socket = this.socket;
    if (socket) for (const id of this.sessions) this.send(socket, { type: "close", sessionId: id });
    this.sessions.clear();
    this.failPending(new Error("This terminal connection was closed."));
    this.socket = null;
    socket?.close(1000, "closed");
    this.data.clear();
    this.exit.clear();
    this.error.clear();
  }

  private hostLabel() {
    return this.opts.hostName ?? "That computer";
  }

  /** The open socket, connecting (auth + attach) if there isn't one. */
  private connect(): Promise<SocketLike> {
    if (this.socket && this.socket.readyState === OPEN) return Promise.resolve(this.socket);
    if (this.connecting) return this.connecting;
    const attempt = (async () => {
      // A fresh token for every connection: the relay closes on expiry.
      const token = await this.opts.getToken();
      if (!token) throw new Error("Sign in to open a terminal.");
      if (this.disposed) throw new Error("This terminal connection was closed.");
      const create = this.opts.createSocket ?? ((url: string) => new WebSocket(url) as unknown as SocketLike);
      const socket = create(this.opts.url);
      await new Promise<void>((resolve, reject) => {
        socket.onopen = () => resolve();
        socket.onerror = () => reject(new Error("Couldn't reach the terminal relay."));
        socket.onclose = () => reject(new Error("Couldn't reach the terminal relay."));
      });
      socket.onmessage = (ev) => {
        if (this.socket !== socket) return;
        const frame = parseHostFrame(ev.data);
        if (frame) this.handle(frame);
      };
      socket.onerror = null;
      socket.onclose = () => this.lost(socket);
      this.socket = socket;
      // The relay reads frames in order, so `open` can follow straight away.
      this.send(socket, { type: "auth", token });
      this.send(socket, { type: "attach", hostId: this.opts.hostId });
      return socket;
    })();
    this.connecting = attempt;
    const clear = () => {
      if (this.connecting === attempt) this.connecting = null;
    };
    attempt.then(clear, clear);
    return attempt;
  }

  private handle(frame: HostFrame) {
    switch (frame.type) {
      case "opened": {
        const p = this.pending.get(frame.sessionId);
        if (!p) {
          // Opened after we gave up on it: close it rather than leave it running.
          if (!this.sessions.has(frame.sessionId) && this.socket) {
            this.send(this.socket, { type: "close", sessionId: frame.sessionId });
          }
          return;
        }
        this.pending.delete(frame.sessionId);
        clearTimeout(p.timer);
        this.sessions.add(frame.sessionId);
        p.resolve(frame.sessionId);
        return;
      }
      case "output":
        if (this.sessions.has(frame.sessionId)) this.data.emit(frame.sessionId, frame.data);
        return;
      case "exit": {
        const p = this.pending.get(frame.sessionId);
        if (p) {
          this.pending.delete(frame.sessionId);
          clearTimeout(p.timer);
          p.reject(new Error(`The terminal exited before it started (code ${frame.code}).`));
          return;
        }
        if (this.sessions.delete(frame.sessionId)) this.exit.emit(frame.sessionId, frame.code);
        return;
      }
      case "error": {
        if (frame.sessionId) {
          const p = this.pending.get(frame.sessionId);
          if (p) {
            this.pending.delete(frame.sessionId);
            clearTimeout(p.timer);
            p.reject(new Error(frame.message));
            return;
          }
          if (this.sessions.has(frame.sessionId)) this.error.emit(frame.message, frame.sessionId);
          return;
        }
        // Not about one session (refused token, unknown host): nothing waiting can start.
        this.failPending(new Error(frame.message));
        this.error.emit(frame.message, undefined);
        return;
      }
    }
  }

  /** The socket dropped: every session on it is over; the next open reconnects. */
  private lost(socket: SocketLike) {
    if (this.socket !== socket) return;
    this.socket = null;
    if (this.disposed) return;
    const message = `Lost the connection to ${this.opts.hostName ?? "that computer"}.`;
    this.failPending(new Error(message));
    const ended = [...this.sessions];
    this.sessions.clear();
    for (const id of ended) this.exit.emit(id, -1);
    if (ended.length > 0) this.error.emit(message, undefined);
  }

  private failPending(err: Error) {
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      this.pending.delete(id);
      p.reject(err);
    }
  }

  private send(socket: SocketLike, frame: BrowserFrame) {
    if (socket.readyState === OPEN) socket.send(JSON.stringify(frame));
  }
}

function defaultSessionId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** The signed-in person's computers running `octonote connect` (GET /terminal/hosts). */
export async function listRelayHosts(opts: {
  apiUrl: string;
  getToken: () => Promise<string | null>;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<TerminalHost[]> {
  const token = await opts.getToken();
  if (!token) return [];
  const path = "/terminal/hosts";
  const res = await (opts.fetchImpl ?? fetch)(`${opts.apiUrl.replace(/\/+$/, "")}${path}`, {
    headers: { accept: "application/json", authorization: `Bearer ${token}` },
    cache: "no-store",
    signal: opts.signal,
  });
  // An API without the relay yet (or a refused token) just means no computers.
  if (res.status === 404 || res.status === 401 || res.status === 403) return [];
  if (!res.ok) throw new Error(`Couldn't list your computers (${res.status}).`);
  const body = unwrapBaseResponse<{ hosts?: unknown }>(await res.json(), path);
  const hosts = Array.isArray(body?.hosts) ? body.hosts : [];
  return hosts.filter(isHost);
}

function isHost(value: unknown): value is TerminalHost {
  if (!value || typeof value !== "object") return false;
  const h = value as Record<string, unknown>;
  return (
    typeof h.hostId === "string" &&
    typeof h.name === "string" &&
    typeof h.platform === "string" &&
    typeof h.connectedAt === "string"
  );
}
