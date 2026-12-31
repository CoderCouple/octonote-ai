/**
 * The terminal relay: WebSocket /terminal/ws on the API's own HTTP server.
 * A computer running `octonote connect` (the host) keeps a connection open;
 * a signed-in browser attaches to one of the same person's hosts and opens
 * terminals on it. The relay only pairs and forwards frames: it never stores
 * or logs what's typed or printed, and it never pairs two different people.
 *
 * One API instance assumed: hosts and browsers must reach the same process.
 * Running several instances needs the registry shared (Postgres
 * LISTEN/NOTIFY or Redis pub/sub routing frames between instances).
 *
 * Rules: first frame is {type:"auth", token} (10 s to send it); hosts use a
 * full CLI token and say hello, browsers a Supabase session and attach;
 * frames over 64 KB close the socket; at most 8 terminals per host;
 * ping/pong heartbeats drop dead sockets; a connection closes when its token
 * expires (browsers send a fresh {type:"auth"} for the same person on token
 * refresh to stay connected) or a CLI token is revoked. Attaching is recorded
 * in the change log as "terminal.attach" (computer name and platform, no
 * content). Browsers with an Origin outside WEB_ORIGIN are refused at the
 * upgrade.
 *
 * A browser stays attached to a computer *id*, not to one connection: when a
 * host drops its terminals end ("exit", code -1) and the same computer saying
 * hello again is picked up by the same browser socket. Only the CLI token
 * that registered a connected computer id may replace it (see hello()).
 * Slow readers pause the sockets that feed them (relay()), so one person
 * can't fill the API's memory by never reading.
 */
import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
  Optional,
} from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import { SUPABASE_CLIENT } from "../../auth/supabase.tokens";
import { ChangeEventsService } from "../../common/change-events.service";
import { withRequestOrigin } from "../../common/request-origin";
import { WorkspaceMembersRepository } from "../../db/repository/workspace-members.repository";
import { CliTokensService } from "../cli-tokens.service";
import {
  DefaultTerminalTokenVerifier,
  type TerminalPrincipal,
  type TerminalTokenVerifier,
} from "./terminal-auth";
import {
  browserFrame,
  hostFrame,
  TERMINAL_CLOSE,
  TERMINAL_MAX_BROWSERS_PER_USER,
  TERMINAL_MAX_FRAME_BYTES,
  TERMINAL_MAX_BUFFERED_BYTES,
  TERMINAL_MAX_HOSTS_PER_USER,
  TERMINAL_MAX_QUEUED_FRAMES,
  TERMINAL_MAX_SESSIONS_PER_HOST,
  TERMINAL_PAUSE_BUFFERED_BYTES,
  type BrowserFrame,
  type HostFrame,
  type RelayFrame,
} from "./terminal-protocol";

export const TERMINAL_WS_PATH = "/terminal/ws";
export const TERMINAL_RELAY_OPTIONS = Symbol("TERMINAL_RELAY_OPTIONS");

export interface TerminalRelayOptions {
  /** Browser origins allowed to connect; defaults to WEB_ORIGIN (comma-separated). */
  allowedOrigins?: string[];
  heartbeatMs?: number;
  authTimeoutMs?: number;
  /** How often a host's CLI token is checked again (revocation). */
  recheckMs?: number;
  verifier?: TerminalTokenVerifier;
}

export interface TerminalHostDto {
  hostId: string;
  name: string;
  platform: string;
  connectedAt: string;
  /** The CLI token the computer signed in with (shown so a person can spot one they don't recognise). */
  tokenId: string | null;
  tokenName: string | null;
  tokenCreatedAt: string | null;
}

interface Conn {
  ws: WebSocket;
  principal: TerminalPrincipal | null;
  token: string | null;
  alive: boolean;
  /** Frames are handled one at a time, in order, even while auth is checked. */
  queue: Promise<void>;
  /** Frames received and not yet handled. */
  queued: number;
  /** Sockets this one is waiting on to drain before it is read again. */
  blockedBy: Set<Conn>;
  /** Sockets paused until this one drains, with what lets each go. */
  blocking: Map<Conn, () => void>;
  expiryTimer: NodeJS.Timeout | null;
  lastCheck: number;
  role: "pending" | "host" | "browser";
}

interface HostEntry {
  conn: Conn;
  userId: string;
  hostId: string;
  name: string;
  platform: string;
  /** The `octonote connect` run that said hello (null from older CLIs). */
  runId: string | null;
  connectedAt: Date;
  /** sessionId → the browser that opened it, and whether the host confirmed it. */
  sessions: Map<string, { browser: BrowserEntry; opened: boolean }>;
  browsers: Set<BrowserEntry>;
}

interface BrowserEntry {
  conn: Conn;
  userId: string;
  /** The computer id it attached to; it stays attached while that computer reconnects. */
  hostId: string | null;
  /** The run of that computer it attached to: only the same run picks it up again. */
  runId: string | null;
  sessions: Set<string>;
}

const hostKey = (userId: string, hostId: string) => `${userId}\u0000${hostId}`;

const tokenFields = (host: HostEntry) => {
  const token = host.conn.principal?.token ?? null;
  return { tokenId: token?.id ?? null, tokenName: token?.name ?? null, tokenCreatedAt: token?.createdAt ?? null };
};

/** The TCP socket under a `ws` connection (to hear when its write buffer drains). */
const rawSocket = (ws: WebSocket) => (ws as unknown as { _socket?: Duplex | null })._socket ?? null;

export function defaultAllowedOrigins(): string[] {
  return (process.env.WEB_ORIGIN ?? "http://localhost:3000")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
}

@Injectable()
export class TerminalRelayService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger("TerminalRelay");
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: TERMINAL_MAX_FRAME_BYTES });
  private readonly verifier: TerminalTokenVerifier;
  private readonly allowedOrigins: Set<string>;
  private readonly heartbeatMs: number;
  private readonly authTimeoutMs: number;
  private readonly recheckMs: number;
  private readonly hosts = new Map<string, HostEntry>();
  private readonly hostsByConn = new Map<Conn, HostEntry>();
  private readonly browsersByConn = new Map<Conn, BrowserEntry>();
  private readonly conns = new Set<Conn>();
  private heartbeat: NodeJS.Timeout | null = null;
  private server: Server | null = null;
  private readonly onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => this.upgrade(req, socket, head);

  constructor(
    @Inject(SUPABASE_CLIENT) supabase: SupabaseClient,
    @Inject(CliTokensService) cliTokens: CliTokensService,
    @Inject(WorkspaceMembersRepository) private readonly members: WorkspaceMembersRepository,
    @Inject(ChangeEventsService) private readonly changeEvents: ChangeEventsService,
    @Optional() @Inject(HttpAdapterHost) private readonly adapterHost: HttpAdapterHost | null = null,
    @Optional() @Inject(TERMINAL_RELAY_OPTIONS) options: TerminalRelayOptions | null = null,
  ) {
    this.verifier = options?.verifier ?? new DefaultTerminalTokenVerifier(supabase, cliTokens);
    this.allowedOrigins = new Set(options?.allowedOrigins ?? defaultAllowedOrigins());
    this.heartbeatMs = options?.heartbeatMs ?? 30_000;
    this.authTimeoutMs = options?.authTimeoutMs ?? 10_000;
    this.recheckMs = options?.recheckMs ?? 5 * 60_000;
  }

  onApplicationBootstrap() {
    const server = this.adapterHost?.httpAdapter?.getHttpServer() as Server | undefined;
    if (server) this.attachTo(server);
  }

  onApplicationShutdown() {
    this.close();
  }

  /** Starts answering upgrades to /terminal/ws on this HTTP server. */
  attachTo(server: Server) {
    if (this.server) return;
    this.server = server;
    server.on("upgrade", this.onUpgrade);
    this.heartbeat = setInterval(() => this.beat(), this.heartbeatMs);
    this.heartbeat.unref?.();
  }

  close() {
    this.server?.off("upgrade", this.onUpgrade);
    this.server = null;
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    for (const conn of this.conns) conn.ws.close(TERMINAL_CLOSE.shutdown, "Server shutting down");
    this.wss.close();
  }

  /** The signed-in person's connected computers (GET /terminal/hosts). */
  listHosts(userId: string): TerminalHostDto[] {
    return [...this.hosts.values()]
      .filter((h) => h.userId === userId)
      .sort((a, b) => a.connectedAt.getTime() - b.connectedAt.getTime())
      .map((h) => ({
        hostId: h.hostId,
        name: h.name,
        platform: h.platform,
        connectedAt: h.connectedAt.toISOString(),
        ...tokenFields(h),
      }));
  }

  /** Counts, for tests and health. */
  stats() {
    let sessions = 0;
    let paused = 0;
    for (const h of this.hosts.values()) sessions += h.sessions.size;
    for (const c of this.conns) if (c.blockedBy.size > 0) paused++;
    return { connections: this.conns.size, hosts: this.hosts.size, browsers: this.browsersByConn.size, sessions, paused };
  }

  // ── Connections ─────────────────────────────────────────────────────────

  private upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    const path = (req.url ?? "").split("?", 1)[0];
    if (path !== TERMINAL_WS_PATH) {
      // Nothing else on this server takes upgrades; leave it to another listener if there is one.
      if (this.server && this.server.listenerCount("upgrade") <= 1) socket.destroy();
      return;
    }
    // Browsers always send Origin; a page on another site must not reach the relay.
    // Hosts (`octonote connect`) send none.
    const origin = req.headers.origin;
    if (origin !== undefined && !this.allowedOrigins.has(origin)) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
      socket.destroy();
      return;
    }
    this.wss.handleUpgrade(req, socket, head, (ws) => this.connection(ws));
  }

  private connection(ws: WebSocket) {
    const conn: Conn = {
      ws,
      principal: null,
      token: null,
      alive: true,
      queue: Promise.resolve(),
      queued: 0,
      blockedBy: new Set(),
      blocking: new Map(),
      expiryTimer: null,
      lastCheck: Date.now(),
      role: "pending",
    };
    this.conns.add(conn);
    const authTimer = setTimeout(() => {
      if (!conn.principal) this.refuse(conn, "Send {type:\"auth\", token} first.", TERMINAL_CLOSE.unauthorized);
    }, this.authTimeoutMs);
    authTimer.unref?.();

    ws.on("pong", () => {
      conn.alive = true;
    });
    ws.on("message", (raw: RawData, isBinary: boolean) => {
      conn.alive = true;
      if (++conn.queued > TERMINAL_MAX_QUEUED_FRAMES) return this.overloaded(conn);
      conn.queue = conn.queue
        .then(() => this.message(conn, raw, isBinary))
        .catch((err: unknown) => this.logger.warn(`terminal frame failed: ${(err as Error)?.message ?? err}`))
        .finally(() => {
          conn.queued--;
        });
    });
    ws.on("close", () => {
      clearTimeout(authTimer);
      this.drop(conn);
    });
    ws.on("error", () => ws.terminate());
  }

  private beat() {
    const now = Date.now();
    for (const conn of this.conns) {
      // A socket paused for a slow reader can't read its pong; the slow reader
      // is the one held to the heartbeat, and dropping it lets this one go.
      if (conn.blockedBy.size > 0) continue;
      if (!conn.alive) {
        conn.ws.terminate();
        continue;
      }
      conn.alive = false;
      conn.ws.ping();
      // CLI tokens have no fixed end here; check now and then that it wasn't revoked.
      if (conn.principal?.via === "cli" && conn.token && now - conn.lastCheck >= this.recheckMs) {
        conn.lastCheck = now;
        const token = conn.token;
        conn.queue = conn.queue.then(async () => {
          const result = await this.verifier.verify(token);
          if (!result.ok) this.refuse(conn, "Token revoked or expired.", TERMINAL_CLOSE.expired);
        });
      }
    }
  }

  private send(conn: Conn, frame: RelayFrame | BrowserFrame | HostFrame) {
    if (conn.ws.readyState !== WebSocket.OPEN) return;
    conn.ws.send(JSON.stringify(frame));
    if (conn.ws.bufferedAmount > TERMINAL_MAX_BUFFERED_BYTES) this.overloaded(conn);
  }

  /**
   * Forwards a frame between the two ends of a terminal. When the receiver
   * has more than TERMINAL_PAUSE_BUFFERED_BYTES waiting to be written, the
   * sender isn't read again until the receiver drains (TCP pushes back on
   * the sender), so the API never buffers much more than that per socket.
   * (A slow browser therefore also slows the computer's other terminals.)
   */
  private relay(from: Conn, to: Conn, frame: BrowserFrame | HostFrame) {
    this.send(to, frame);
    if (to.ws.readyState !== WebSocket.OPEN || to.ws.bufferedAmount <= TERMINAL_PAUSE_BUFFERED_BYTES) return;
    if (to.blocking.has(from)) return;
    const socket = rawSocket(to.ws);
    if (!socket) return;
    const release = () => {
      socket.off("drain", release);
      to.blocking.delete(from);
      from.blockedBy.delete(to);
      if (from.blockedBy.size === 0 && from.ws.readyState === WebSocket.OPEN) {
        from.alive = true;
        from.ws.resume();
      }
    };
    to.blocking.set(from, release);
    from.blockedBy.add(to);
    from.ws.pause();
    socket.on("drain", release);
  }

  /** Too much waiting on this socket: give up on it rather than on the API's memory. */
  private overloaded(conn: Conn) {
    if (conn.ws.readyState !== WebSocket.OPEN) return;
    // A close frame would only queue behind what it can't write; cut it off.
    conn.ws.terminate();
  }

  private refuse(conn: Conn, message: string, code: number) {
    this.send(conn, { type: "error", message });
    conn.ws.close(code, message.slice(0, 120));
  }

  // ── Frames ──────────────────────────────────────────────────────────────

  private async message(conn: Conn, raw: RawData, isBinary: boolean) {
    if (conn.ws.readyState !== WebSocket.OPEN) return;
    if (isBinary) return this.send(conn, { type: "error", message: "Send JSON text frames." });
    let json: unknown;
    try {
      json = JSON.parse(raw.toString());
    } catch {
      return this.send(conn, { type: "error", message: "Not JSON." });
    }

    if (!conn.principal) {
      const type = (json as { type?: unknown } | null)?.type;
      const token = (json as { token?: unknown } | null)?.token;
      if (type !== "auth" || typeof token !== "string" || !token) {
        return this.refuse(conn, "Send {type:\"auth\", token} first.", TERMINAL_CLOSE.unauthorized);
      }
      return this.authenticate(conn, token);
    }

    if (conn.role === "host") {
      const parsed = hostFrame.safeParse(json);
      if (!parsed.success) return this.send(conn, { type: "error", message: "Unknown or malformed frame." });
      return this.fromHost(conn, parsed.data);
    }

    const parsed = (conn.principal.via === "cli" ? hostFrame : browserFrame).safeParse(json);
    if (!parsed.success) return this.send(conn, { type: "error", message: "Unknown or malformed frame." });
    const frame = parsed.data;
    if (frame.type === "auth") return this.reauthenticate(conn, frame.token);
    if (conn.principal.via === "cli") {
      if (frame.type !== "hello") return this.send(conn, { type: "error", message: "Say hello first." });
      return this.hello(conn, frame);
    }
    return this.fromBrowser(conn, frame as BrowserFrame);
  }

  private async authenticate(conn: Conn, token: string) {
    const result = await this.verifier.verify(token);
    if (conn.ws.readyState !== WebSocket.OPEN) return;
    if (!result.ok) return this.refuse(conn, result.message, TERMINAL_CLOSE.unauthorized);
    const { principal } = result;
    if (principal.via === "web") {
      const open = [...this.browsersByConn.values()].filter((b) => b.userId === principal.userId).length;
      if (open >= TERMINAL_MAX_BROWSERS_PER_USER) {
        return this.refuse(conn, "Too many terminal windows open.", TERMINAL_CLOSE.tooMany);
      }
      conn.role = "browser";
      this.browsersByConn.set(conn, { conn, userId: principal.userId, hostId: null, runId: null, sessions: new Set() });
    }
    conn.principal = principal;
    conn.token = token;
    conn.lastCheck = Date.now();
    this.scheduleExpiry(conn);
  }

  /** A fresh token for the same person keeps a browser connected past its old token's expiry. */
  private async reauthenticate(conn: Conn, token: string) {
    const result = await this.verifier.verify(token);
    if (conn.ws.readyState !== WebSocket.OPEN) return;
    if (!result.ok || result.principal.userId !== conn.principal?.userId || result.principal.via !== conn.principal.via) {
      return this.refuse(conn, result.ok ? "That token is for someone else." : result.message, TERMINAL_CLOSE.unauthorized);
    }
    conn.principal = result.principal;
    conn.token = token;
    conn.lastCheck = Date.now();
    this.scheduleExpiry(conn);
  }

  private scheduleExpiry(conn: Conn) {
    if (conn.expiryTimer) clearTimeout(conn.expiryTimer);
    conn.expiryTimer = null;
    const at = conn.principal?.expiresAt;
    if (at == null) return;
    // setTimeout overflows past ~24.8 days; tokens with an end that far off are rechecked by then.
    const wait = Math.min(Math.max(0, at - Date.now()), 2 ** 31 - 1);
    conn.expiryTimer = setTimeout(() => this.refuse(conn, "Session expired.", TERMINAL_CLOSE.expired), wait);
    conn.expiryTimer.unref?.();
  }

  private async hello(conn: Conn, frame: Extract<HostFrame, { type: "hello" }>) {
    const userId = conn.principal!.userId;
    const key = hostKey(userId, frame.hostId);
    const previous = this.hosts.get(key);
    if (previous && previous.conn.principal?.token?.id !== conn.principal!.token?.id) {
      // A computer id is just what the client says, so a different token (a
      // leaked one, say) must not take over a connected computer and receive
      // what the person types. Unless the connected one's token stopped working.
      const stillValid = previous.conn.token ? (await this.verifier.verify(previous.conn.token)).ok : false;
      if (conn.ws.readyState !== WebSocket.OPEN) return;
      if (stillValid && this.hosts.get(key) === previous) {
        return this.refuse(conn, "That computer id is already connected.", TERMINAL_CLOSE.hostIdInUse);
      }
      if (!stillValid) this.refuse(previous.conn, "Token revoked or expired.", TERMINAL_CLOSE.expired);
    }
    const runId = frame.runId ?? null;
    const current = this.hosts.get(key);
    if (current && current.runId !== runId) {
      // Same token, another run: a second `octonote connect`, or anyone who
      // read the token from one of this computer's terminals. Never let it
      // take over the live one (and what the person types there).
      return this.refuse(conn, "That computer id is already connected.", TERMINAL_CLOSE.hostIdInUse);
    }
    if (current) {
      // The same run connected again (a network blip). The newer connection
      // wins and the older one is told not to come back (4409 is final for
      // the CLI), so two of them never take turns replacing each other.
      this.removeHost(current, "This computer reconnected.");
      current.conn.ws.close(TERMINAL_CLOSE.replaced, "Replaced by a newer connection");
    } else if (this.listHosts(userId).length >= TERMINAL_MAX_HOSTS_PER_USER) {
      return this.refuse(conn, "Too many computers connected.", TERMINAL_CLOSE.tooMany);
    }
    const host: HostEntry = {
      conn,
      userId,
      hostId: frame.hostId,
      name: frame.name,
      platform: frame.platform,
      runId,
      connectedAt: new Date(),
      sessions: new Map(),
      browsers: new Set(),
    };
    conn.role = "host";
    this.hosts.set(key, host);
    this.hostsByConn.set(conn, host);
    // Browsers still attached to this computer id pick it up again, if it's
    // the same run; a new run has to be attached to on purpose.
    for (const browser of this.browsersByConn.values()) {
      if (browser.userId !== userId || browser.hostId !== host.hostId) continue;
      if (browser.runId !== runId) {
        browser.hostId = null;
        browser.runId = null;
        this.send(browser.conn, { type: "error", message: `${host.name} was connected again. Open a new terminal to use it.` });
        continue;
      }
      host.browsers.add(browser);
      this.send(browser.conn, this.attachedFrame(host));
    }
  }

  private attachedFrame(host: HostEntry): RelayFrame {
    return { type: "attached", hostId: host.hostId, name: host.name, platform: host.platform, ...tokenFields(host) };
  }

  /** The computer a browser is attached to, if it's connected right now. */
  private hostOf(browser: BrowserEntry): HostEntry | null {
    return browser.hostId ? (this.hosts.get(hostKey(browser.userId, browser.hostId)) ?? null) : null;
  }

  private fromHost(conn: Conn, frame: HostFrame) {
    const host = this.hostsByConn.get(conn);
    if (!host) return;
    if (frame.type === "auth") return this.reauthenticate(conn, frame.token);
    if (frame.type === "hello") return this.send(conn, { type: "error", message: "Already said hello." });
    if (frame.type === "error" && !frame.sessionId) {
      for (const browser of host.browsers) this.send(browser.conn, { type: "error", message: frame.message });
      return;
    }
    const sessionId = frame.sessionId!;
    const session = host.sessions.get(sessionId);
    if (!session) return; // closed already, or never this host's
    this.relay(conn, session.browser.conn, frame);
    if (frame.type === "opened") session.opened = true;
    // A session that ended, or failed to start, frees its slot.
    if (frame.type === "exit" || (frame.type === "error" && !session.opened)) {
      host.sessions.delete(sessionId);
      session.browser.sessions.delete(sessionId);
    }
  }

  private async fromBrowser(conn: Conn, frame: BrowserFrame) {
    const browser = this.browsersByConn.get(conn);
    if (!browser) return;
    if (frame.type === "attach") return this.attach(browser, frame.hostId);
    if (frame.type === "auth") return;

    const host = this.hostOf(browser);
    if (!host) {
      return this.send(conn, { type: "error", sessionId: frame.sessionId, message: "Attach to a computer first." });
    }
    if (frame.type === "open") {
      if (host.sessions.has(frame.sessionId)) {
        return this.send(conn, { type: "error", sessionId: frame.sessionId, message: "That session id is in use." });
      }
      if (host.sessions.size >= TERMINAL_MAX_SESSIONS_PER_HOST) {
        return this.send(conn, {
          type: "error",
          sessionId: frame.sessionId,
          message: `At most ${TERMINAL_MAX_SESSIONS_PER_HOST} terminals can be open on one computer.`,
        });
      }
      host.sessions.set(frame.sessionId, { browser, opened: false });
      browser.sessions.add(frame.sessionId);
      return this.relay(conn, host.conn, {
        type: "open",
        sessionId: frame.sessionId,
        cols: frame.cols,
        rows: frame.rows,
        cwd: frame.cwd ?? null,
        command: frame.command ?? null,
        project: frame.project ? { id: frame.project.id, name: frame.project.name } : null,
      });
    }

    // input / resize / close: only for this browser's own sessions.
    if (!browser.sessions.has(frame.sessionId) || host.sessions.get(frame.sessionId)?.browser !== browser) {
      return this.send(conn, { type: "error", sessionId: frame.sessionId, message: "No such terminal." });
    }
    this.relay(conn, host.conn, frame);
    if (frame.type === "close") {
      host.sessions.delete(frame.sessionId);
      browser.sessions.delete(frame.sessionId);
    }
  }

  private async attach(browser: BrowserEntry, hostId: string) {
    // Keyed by the signed-in person, so another person's computer is simply not found.
    const host = this.hosts.get(hostKey(browser.userId, hostId));
    if (!host) return this.send(browser.conn, { type: "error", message: "That computer isn't connected." });
    if (browser.hostId !== null && browser.hostId !== hostId) {
      if (browser.sessions.size > 0) {
        return this.send(browser.conn, { type: "error", message: "Close this window's terminals before switching computers." });
      }
      this.hostOf(browser)?.browsers.delete(browser);
    }
    browser.hostId = hostId;
    browser.runId = host.runId;
    host.browsers.add(browser);
    this.send(browser.conn, this.attachedFrame(host));
    await this.recordAttach(host);
  }

  private async recordAttach(host: HostEntry) {
    try {
      const memberships = await this.members.listForUser(host.userId);
      const workspace = memberships.find((m) => m.role === "OWNER") ?? memberships[0];
      if (!workspace) return;
      await withRequestOrigin({ via: "web", agent: null, session: null }, () =>
        this.changeEvents.record({
          workspaceId: workspace.workspaceId,
          userId: host.userId,
          entityType: "terminal_host",
          entityId: host.hostId,
          action: "terminal.attach",
          // Which computer, never what's typed or printed.
          after: { name: host.name, platform: host.platform },
        }),
      );
    } catch (err) {
      this.logger.warn(`terminal.attach not recorded: ${(err as Error)?.message ?? err}`);
    }
  }

  // ── Disconnects ─────────────────────────────────────────────────────────

  private drop(conn: Conn) {
    this.conns.delete(conn);
    if (conn.expiryTimer) clearTimeout(conn.expiryTimer);
    // Whoever was paused waiting for this socket to drain can go on.
    for (const release of [...conn.blocking.values()]) release();
    for (const to of [...conn.blockedBy]) to.blocking.get(conn)?.();
    conn.blockedBy.clear();
    const host = this.hostsByConn.get(conn);
    if (host) this.removeHost(host, `${host.name} disconnected.`);
    const browser = this.browsersByConn.get(conn);
    if (browser) {
      this.browsersByConn.delete(conn);
      const attached = this.hostOf(browser);
      if (attached) {
        attached.browsers.delete(browser);
        // The window went away: end its terminals on the computer.
        for (const sessionId of browser.sessions) {
          if (attached.sessions.get(sessionId)?.browser !== browser) continue;
          attached.sessions.delete(sessionId);
          this.send(attached.conn, { type: "close", sessionId });
        }
      }
      browser.sessions.clear();
    }
  }

  /**
   * Forgets a host and tells its browsers their terminals ended. The browsers
   * stay attached to its computer id, so they get it back when it says hello
   * again.
   */
  private removeHost(host: HostEntry, message: string) {
    this.hostsByConn.delete(host.conn);
    const key = hostKey(host.userId, host.hostId);
    if (this.hosts.get(key) === host) this.hosts.delete(key);
    for (const [sessionId, { browser }] of host.sessions) {
      this.send(browser.conn, { type: "exit", sessionId, code: -1 });
      browser.sessions.delete(sessionId);
    }
    host.sessions.clear();
    for (const browser of host.browsers) this.send(browser.conn, { type: "error", message });
    host.browsers.clear();
  }
}
