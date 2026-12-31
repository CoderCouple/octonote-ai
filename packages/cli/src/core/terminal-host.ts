/**
 * The terminal host behind `octonote connect`: one outbound WebSocket to the
 * API's relay (/terminal/ws), and a pseudo-terminal per session a browser
 * opens. The relay pairs this computer only with browsers signed in as the
 * same person and never stores what goes through; this side never listens
 * on a port.
 *
 * Frames (JSON text, the terminal contract shared with the relay and web):
 *   → {type:"auth", token}  then  {type:"hello", hostId, name, platform}
 *   ← {type:"open", sessionId, cols, rows, cwd?, command?, project?}
 *   ← {type:"input"|"resize"|"close", sessionId, …}
 *   → {type:"opened"|"output"|"exit"|"error", sessionId, …}
 *
 * A dropped connection is retried with backoff. Its sessions end with it:
 * the relay forgets a host's sessions when its socket drops and the contract
 * has no way to resume one, so a terminal kept running would be unreachable
 * (and still hold the token). Another `octonote connect` on this computer
 * taking over (4409) or a relay that says we broke the protocol (4400) stops
 * for good instead of retrying.
 */
import { randomBytes } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import WebSocket from "ws";
import { CliError } from "./errors.js";
import type { Pty, PtyModule } from "./pty.js";

export const AGENT_COMMANDS = ["claude", "codex", "gemini"] as const;
export type AgentCommand = (typeof AGENT_COMMANDS)[number];

/** The relay's limits, mirrored so we never send what it would refuse. */
export const MAX_SESSIONS = 8;
export const MAX_FRAME_BYTES = 64 * 1024;
/** Characters of output per frame: escaped JSON stays well under 64 KB. */
const OUTPUT_CHUNK = 8 * 1024;
/** Pause the terminals while this much is waiting to go out. */
const HIGH_WATER = 1024 * 1024;
const LOW_WATER = 256 * 1024;
/** A connection that lasted this long resets the backoff. */
const STABLE_MS = 10_000;
/** Close codes a relay uses for a refused sign-in: check the token before retrying. */
const AUTH_CLOSE_CODES = new Set([1008, 4001, 4003, 4401, 4403]);
/** The relay's other close codes (TERMINAL_CLOSE in its protocol). */
const CLOSE_REPLACED = 4409;
const CLOSE_PROTOCOL = 4400;
const CLOSE_TOO_MANY = 4429;

/** Why the relay closed us, in words, for the codes it explains. */
function closeReason(code: number): string | null {
  if (code === CLOSE_TOO_MANY) return "too many connections for your account";
  if (code === 1001) return "Octonote is restarting";
  return null;
}

export type HostEvent =
  | { event: "connecting"; url: string; attempt: number }
  | { event: "connected"; hostId: string; name: string }
  | {
      event: "disconnected";
      code: number;
      retryInMs: number;
      /** Terminals that ended with the connection. */
      endedSessions: number;
      reason: string | null;
    }
  | {
      event: "session_opened";
      sessionId: string;
      cwd: string;
      command: AgentCommand | null;
      projectId: string | null;
    }
  | { event: "session_exited"; sessionId: string; code: number }
  | { event: "session_refused"; sessionId: string | null; reason: string }
  | { event: "relay_error"; message: string }
  | { event: "stopped"; reason: string };

export interface TerminalHostOptions {
  /** wss://…/terminal/ws — see relayUrl(). */
  url: string;
  /** The CLI's ont_ token: signs this host in and is handed to its terminals. */
  token: string;
  apiUrl: string;
  hostId: string;
  name: string;
  platform: string;
  /** Where terminals start when the browser doesn't say (--dir). */
  dir: string;
  pty: PtyModule;
  /** Environment terminals inherit; default process.env. */
  baseEnv?: NodeJS.ProcessEnv;
  /** The shell for plain terminals; default $SHELL. */
  shell?: string;
  onEvent?: (e: HostEvent) => void;
  /** After a refused sign-in: false means the token is no longer valid. */
  checkAuth?: () => Promise<boolean>;
  backoff?: { initialMs?: number; maxMs?: number };
  heartbeatMs?: number;
  userAgent?: string;
}

/** The relay's address from the API's: http(s) → ws(s), path /terminal/ws. */
export function relayUrl(apiUrl: string): string {
  return `${apiUrl.replace(/\/+$/, "").replace(/^http/, "ws")}/terminal/ws`;
}

/** Inherited variables that would mislabel terminals (an agent's, a project's). */
const STRIP_ENV = new Set([
  "OCTONOTE_PROJECT",
  "OCTONOTE_AGENT",
  "CLAUDECODE",
  "CLAUDE_CODE_ENTRYPOINT",
  "CODEX_SANDBOX",
  "GEMINI_CLI",
]);

/** A terminal's environment: the user's, plus how to reach Octonote as them. */
export function sessionEnv(
  base: NodeJS.ProcessEnv,
  opts: {
    token: string;
    apiUrl: string;
    projectId: string | null;
    command: AgentCommand | null;
  },
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(base))
    if (v !== undefined && !STRIP_ENV.has(k)) env[k] = v;
  env.TERM = "xterm-256color";
  env.COLORTERM = "truecolor";
  env.OCTONOTE_TOKEN = opts.token;
  env.OCTONOTE_API_URL = opts.apiUrl;
  if (opts.projectId) env.OCTONOTE_PROJECT = opts.projectId;
  if (opts.command) env.OCTONOTE_AGENT = AGENT_IDS[opts.command];
  return env;
}

/**
 * The agent id History and the review card know ("Claude Code for Sunil"),
 * not the command that starts it.
 */
export const AGENT_IDS: Record<AgentCommand, string> = { claude: "claude-code", codex: "codex", gemini: "gemini-cli" };

/**
 * What to run: the agent through the user's login shell (so its PATH — nvm,
 * Homebrew — is the one they know), or the shell itself. The command is one
 * of three fixed names, never text from the browser.
 */
export function commandLine(
  command: AgentCommand | null,
  opts: { shell?: string; platform?: string; env?: NodeJS.ProcessEnv } = {},
): { file: string; args: string[] } {
  const env = opts.env ?? process.env;
  if ((opts.platform ?? process.platform) === "win32") {
    if (command)
      return { file: env.ComSpec || "cmd.exe", args: ["/d", "/c", command] };
    return { file: opts.shell || env.ComSpec || "powershell.exe", args: [] };
  }
  const shell = opts.shell || env.SHELL || "/bin/sh";
  if (command) return { file: shell, args: ["-l", "-i", "-c", `exec ${command}`] };
  return { file: shell, args: ["-l"] };
}

/** A folder from the browser or --dir: "~" expanded, must exist. */
export function resolveCwd(dir: string, fallback: string): string | null {
  const raw = dir.trim();
  if (!raw) return fallback;
  const expanded =
    raw === "~" ? homedir() : raw.startsWith("~/") ? join(homedir(), raw.slice(2)) : raw;
  const full = isAbsolute(expanded) ? expanded : resolve(fallback, expanded);
  try {
    return existsSync(full) && statSync(full).isDirectory() ? full : null;
  } catch {
    return null;
  }
}

const isSessionId = (v: unknown): v is string =>
  typeof v === "string" && /^[\w.:-]{1,100}$/.test(v);
const dim = (v: unknown, fallback: number) =>
  typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 1000 ? v : fallback;

/** Output in frame-sized pieces, never splitting a surrogate pair (an emoji). */
export function chunks(data: string, size = OUTPUT_CHUNK): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < data.length) {
    let end = Math.min(data.length, i + size);
    const last = data.charCodeAt(end - 1);
    if (end < data.length && last >= 0xd800 && last <= 0xdbff) end--;
    out.push(data.slice(i, end));
    i = end;
  }
  return out;
}

interface Session {
  pty: Pty;
  closing: boolean;
}

type Frame = Record<string, unknown> & { type: string };

export class TerminalHost {
  private ws: WebSocket | null = null;
  private readonly sessions = new Map<string, Session>();
  private attempt = 0;
  private openedAt = 0;
  private stopping = false;
  private paused = false;
  private retryTimer: NodeJS.Timeout | null = null;
  private heartbeat: NodeJS.Timeout | null = null;
  private drainTimer: NodeJS.Timeout | null = null;
  /**
   * This run's id, sent with hello and kept only in memory (never in the
   * terminals' environment): the relay lets only this run replace its own
   * connection, so a terminal that reads the token can't take the computer over.
   */
  private readonly runId = randomBytes(18).toString("base64url");
  private done!: { resolve: () => void; reject: (err: unknown) => void };

  constructor(private readonly opts: TerminalHostOptions) {}

  /** Connects and serves until stop() (resolves), or a revoked token / another host taking over (rejects). */
  run(): Promise<void> {
    const finished = new Promise<void>((resolve, reject) => {
      this.done = { resolve, reject };
    });
    this.connect();
    return finished;
  }

  /** Ends every session and the connection. Safe to call twice. */
  stop(reason = "stopped") {
    if (this.stopping) return;
    this.stopping = true;
    this.clearTimers();
    this.killAll();
    if (this.ws) {
      this.ws.removeAllListeners("close");
      this.ws.on("error", () => undefined);
      this.ws.close(1000, "host stopped");
      this.ws = null;
    }
    this.emit({ event: "stopped", reason });
    this.done?.resolve();
  }

  /** Synchronous, for process "exit": no terminal outlives the CLI. */
  killAll() {
    for (const [id, s] of this.sessions) {
      s.closing = true;
      try {
        s.pty.kill();
      } catch {
        // Already gone.
      }
      this.sessions.delete(id);
    }
  }

  get sessionCount() {
    return this.sessions.size;
  }

  private emit(e: HostEvent) {
    this.opts.onEvent?.(e);
  }

  private clearTimers() {
    for (const t of [this.retryTimer, this.drainTimer]) if (t) clearTimeout(t);
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.retryTimer = this.drainTimer = this.heartbeat = null;
    this.paused = false;
  }

  private connect() {
    if (this.stopping) return;
    this.emit({ event: "connecting", url: this.opts.url, attempt: this.attempt });
    const ws = new WebSocket(this.opts.url, {
      maxPayload: 1024 * 1024,
      handshakeTimeout: 15_000,
      headers: { "user-agent": this.opts.userAgent ?? "octonote-cli" },
    });
    this.ws = ws;
    let alive = true;
    ws.on("open", () => {
      this.openedAt = Date.now();
      ws.send(JSON.stringify({ type: "auth", token: this.opts.token }));
      ws.send(
        JSON.stringify({
          type: "hello",
          hostId: this.opts.hostId,
          name: this.opts.name,
          platform: this.opts.platform,
          runId: this.runId,
        }),
      );
      this.emit({ event: "connected", hostId: this.opts.hostId, name: this.opts.name });
      // Our own heartbeat: a connection that stops answering pings is dead
      // even if no close ever arrives (laptop sleep, a NAT forgetting us).
      const every = this.opts.heartbeatMs ?? 25_000;
      this.heartbeat = setInterval(() => {
        if (!alive) {
          ws.terminate();
          return;
        }
        alive = false;
        ws.ping();
      }, every);
    });
    ws.on("pong", () => (alive = true));
    ws.on("message", (raw, isBinary) => {
      alive = true;
      if (isBinary) return;
      const text = raw.toString();
      if (Buffer.byteLength(text) > MAX_FRAME_BYTES) return;
      let frame: unknown;
      try {
        frame = JSON.parse(text);
      } catch {
        return;
      }
      if (frame && typeof frame === "object" && typeof (frame as Frame).type === "string")
        this.handle(frame as Frame);
    });
    ws.on("error", () => undefined); // "close" follows and handles it
    ws.on("close", (code) => void this.onClose(ws, code));
  }

  private async onClose(ws: WebSocket, code: number) {
    if (this.ws !== ws) return;
    this.ws = null;
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    if (this.stopping) return;
    // The relay has forgotten this connection's sessions: end them now, or
    // they'd run on unreachable (and count against MAX_SESSIONS).
    const endedSessions = this.sessions.size;
    this.killAll();
    this.clearTimers();
    if (code === CLOSE_REPLACED)
      return this.fail(
        "replaced",
        new CliError("Another `octonote connect` on this computer took over.", "HOST_REPLACED", {
          hint: "Only one can run per computer. Use that one, or stop it and run this again.",
        }),
      );
    if (code === CLOSE_PROTOCOL)
      return this.fail(
        "protocol",
        new CliError("Octonote's terminal relay didn't understand this CLI.", "RELAY_PROTOCOL", {
          hint: "Update the CLI (npm i -g @octonote/cli), then run `octonote connect` again.",
        }),
      );
    if (AUTH_CLOSE_CODES.has(code) && this.opts.checkAuth) {
      const ok = await this.opts.checkAuth().catch(() => true);
      if (this.stopping) return;
      if (!ok)
        return this.fail(
          "unauthorized",
          new CliError("Octonote refused this computer's sign-in.", "UNAUTHORIZED", {
            hint: "Your token was revoked or expired. Run `octonote login`, then `octonote connect` again.",
          }),
        );
    }
    if (this.openedAt && Date.now() - this.openedAt >= STABLE_MS) this.attempt = 0;
    this.openedAt = 0;
    const initial = this.opts.backoff?.initialMs ?? 1000;
    const max = this.opts.backoff?.maxMs ?? 30_000;
    const base = Math.min(max, initial * 2 ** this.attempt);
    const retryInMs = Math.round(base * (0.75 + Math.random() * 0.5));
    this.attempt++;
    this.emit({ event: "disconnected", code, retryInMs, endedSessions, reason: closeReason(code) });
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.connect();
    }, retryInMs);
  }

  /** Stops for good: run() rejects with err. */
  private fail(reason: string, err: CliError) {
    this.stopping = true;
    this.clearTimers();
    this.killAll();
    this.emit({ event: "stopped", reason });
    this.done.reject(err);
  }

  private send(frame: Frame) {
    const text = JSON.stringify(frame);
    const ws = this.ws;
    // Not connected: nothing to keep. Every session ends with the connection,
    // and a new one starts with none for the relay to route to.
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(text);
    this.watchPressure(ws);
  }

  /** A slow browser mustn't make us queue output without limit: pause the terminals until it drains. */
  private watchPressure(ws: WebSocket) {
    if (this.paused || ws.bufferedAmount < HIGH_WATER) return;
    this.paused = true;
    for (const s of this.sessions.values()) s.pty.pause?.();
    const check = () => {
      if (this.ws === ws && ws.readyState === WebSocket.OPEN && ws.bufferedAmount > LOW_WATER) {
        this.drainTimer = setTimeout(check, 50);
        return;
      }
      this.drainTimer = null;
      this.paused = false;
      for (const s of this.sessions.values()) s.pty.resume?.();
    };
    this.drainTimer = setTimeout(check, 50);
  }

  private refuse(sessionId: string | null, message: string) {
    this.send({ type: "error", ...(sessionId ? { sessionId } : {}), message });
    this.emit({ event: "session_refused", sessionId, reason: message });
  }

  private handle(frame: Frame) {
    const sessionId = isSessionId(frame.sessionId) ? frame.sessionId : null;
    const session = sessionId ? this.sessions.get(sessionId) : undefined;
    switch (frame.type) {
      case "open":
        if (!sessionId) return this.refuse(null, "A session needs an id.");
        return this.open(sessionId, frame);
      case "input":
        if (session && !session.closing && typeof frame.data === "string")
          session.pty.write(frame.data);
        return;
      case "resize":
        if (session && !session.closing) {
          try {
            session.pty.resize(dim(frame.cols, 80), dim(frame.rows, 24));
          } catch {
            // The terminal just exited.
          }
        }
        return;
      case "close":
        if (session && !session.closing) {
          session.closing = true;
          try {
            session.pty.kill();
          } catch {
            // Already gone; onExit reports it.
          }
        }
        return;
      case "ping":
        this.send({ type: "pong" });
        return;
      case "error":
        if (typeof frame.message === "string")
          this.emit({ event: "relay_error", message: frame.message });
        return;
      default:
        return; // newer frame types: ignore
    }
  }

  private open(sessionId: string, frame: Frame) {
    if (this.sessions.has(sessionId))
      return this.refuse(sessionId, "That session is already open.");
    if (this.sessions.size >= MAX_SESSIONS)
      return this.refuse(
        sessionId,
        `This computer already has ${MAX_SESSIONS} terminals open. Close one first.`,
      );
    const rawCommand = frame.command ?? null;
    if (rawCommand !== null && !AGENT_COMMANDS.includes(rawCommand as AgentCommand))
      return this.refuse(sessionId, "Terminals can run claude, codex or gemini, or a shell.");
    const command = rawCommand as AgentCommand | null;
    const cwd =
      typeof frame.cwd === "string" && frame.cwd.trim()
        ? resolveCwd(frame.cwd, this.opts.dir)
        : this.opts.dir;
    if (!cwd) return this.refuse(sessionId, `No folder ${String(frame.cwd)} on this computer.`);
    const project =
      frame.project && typeof frame.project === "object"
        ? (frame.project as { id?: unknown })
        : null;
    const projectId =
      project && typeof project.id === "string" && /^[\w-]{1,100}$/.test(project.id)
        ? project.id
        : null;

    const { file, args } = commandLine(command, {
      shell: this.opts.shell,
      env: this.opts.baseEnv,
    });
    let pty: Pty;
    try {
      pty = this.opts.pty.spawn(file, args, {
        name: "xterm-256color",
        cols: dim(frame.cols, 80),
        rows: dim(frame.rows, 24),
        cwd,
        env: sessionEnv(this.opts.baseEnv ?? process.env, {
          token: this.opts.token,
          apiUrl: this.opts.apiUrl,
          projectId,
          command,
        }),
      });
    } catch (err) {
      return this.refuse(
        sessionId,
        `Couldn't start ${command ?? "a shell"}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const session: Session = { pty, closing: false };
    this.sessions.set(sessionId, session);
    if (this.paused) pty.pause?.();
    pty.onData((data) => {
      // Ended (closed, or with a dropped connection): its last words go nowhere.
      if (this.sessions.get(sessionId) !== session) return;
      for (const part of chunks(data))
        this.send({ type: "output", sessionId, data: part });
    });
    pty.onExit(({ exitCode }) => {
      // killAll() already forgot it (stopping): nobody to tell.
      if (this.sessions.get(sessionId) !== session) return;
      this.sessions.delete(sessionId);
      this.send({ type: "exit", sessionId, code: exitCode });
      this.emit({ event: "session_exited", sessionId, code: exitCode });
    });
    this.send({ type: "opened", sessionId });
    this.emit({ event: "session_opened", sessionId, cwd, command, projectId });
  }
}
