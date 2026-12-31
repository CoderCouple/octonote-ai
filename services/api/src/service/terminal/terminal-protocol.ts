/**
 * The terminal relay's wire format (WebSocket /terminal/ws, JSON text frames).
 * Shared contract with `octonote connect` (the host), the web terminal (the
 * browser) and the desktop app — keep the names and shapes in step with them.
 *
 * First frame from either side: {type:"auth", token}. Hosts use an `ont_…`
 * CLI token, browsers a Supabase access token. Then:
 *   host → relay     {type:"hello", hostId, name, platform}
 *   browser → relay  {type:"attach", hostId}            (relay answers {type:"attached", hostId, name, platform})
 *   browser → host   open | input | resize | close        (routed by sessionId)
 *   host → browser   opened | output | exit | error       (routed by sessionId)
 * The relay itself sends {type:"error", sessionId?, message} for refusals.
 *
 * Staying connected:
 *   - Browsers send a fresh {type:"auth", token} on the open socket whenever
 *     their Supabase session refreshes (onAuthStateChange TOKEN_REFRESHED);
 *     otherwise the relay closes the socket at the old token's expiry (4403)
 *     and the host closes that browser's terminals. A token for another
 *     person is refused (4401).
 *   - When a host drops, each of its terminals ends with {type:"exit",
 *     sessionId, code:-1}, then one {type:"error", message} without a
 *     sessionId. The browser stays attached to that computer id: when the
 *     same computer says hello again, the same socket can open terminals on
 *     it with no new attach (the relay sends {type:"attached"} again).
 *   - One connection per computer id. A hello for a connected id from the
 *     SAME CLI token and the SAME run (`runId`) replaces the older
 *     connection (a network blip), which is closed with 4409 and must not
 *     reconnect. A hello from a different token, or the same token but
 *     another run (a second `octonote connect`, or someone who read the
 *     token from a terminal's environment), is refused ("That computer id is
 *     already connected.", 4412) while the connected one is there; hosts
 *     retry that one with backoff.
 *   - Browsers attached to a computer id are picked up again only by the
 *     same run. A new run gets them told ({type:"error"}) and detached, so
 *     they attach again on purpose instead of silently moving to it.
 *   - Slow readers: when a socket has more than TERMINAL_PAUSE_BUFFERED_BYTES
 *     waiting to be written, the relay stops reading from the sockets feeding
 *     it until it drains; past TERMINAL_MAX_BUFFERED_BYTES it is closed (1013).
 */
import { z } from "zod";

/** Largest frame either side may send; bigger ones close the socket (1009). */
export const TERMINAL_MAX_FRAME_BYTES = 64 * 1024;
/** Terminals open at once on one computer. */
export const TERMINAL_MAX_SESSIONS_PER_HOST = 8;
/** Computers one person may have connected at once. */
export const TERMINAL_MAX_HOSTS_PER_USER = 20;
/** Browser connections one person may have open at once. */
export const TERMINAL_MAX_BROWSERS_PER_USER = 40;
/** Bytes waiting on a socket before the relay stops reading from the sockets feeding it. */
export const TERMINAL_PAUSE_BUFFERED_BYTES = 1024 * 1024;
/** Bytes waiting on a socket before the relay gives up on it (1013). */
export const TERMINAL_MAX_BUFFERED_BYTES = 8 * 1024 * 1024;
/** Frames received but not yet handled on one connection before it is closed (1013). */
export const TERMINAL_MAX_QUEUED_FRAMES = 256;

export const TERMINAL_AGENTS = ["claude", "codex", "gemini"] as const;
export type TerminalAgent = (typeof TERMINAL_AGENTS)[number];

const id = (max: number) => z.string().min(1).max(max).regex(/^[A-Za-z0-9_.:-]+$/);
const size = z.number().int().min(1).max(1000);

export const authFrame = z.object({ type: z.literal("auth"), token: z.string().min(1).max(8192) });

export const helloFrame = z.object({
  type: z.literal("hello"),
  hostId: id(200),
  name: z.string().max(200).transform((s) => s.trim() || "Computer"),
  platform: z.string().max(50),
  /**
   * Random per `octonote connect` run, kept in its memory only (never in the
   * terminals' environment or on disk). Only the same run may replace a
   * connected computer id, so a terminal that reads the host's token can't
   * take over the computer. Older CLIs leave it out.
   */
  runId: id(128).optional(),
});

export const attachFrame = z.object({ type: z.literal("attach"), hostId: id(200) });

export const openFrame = z.object({
  type: z.literal("open"),
  sessionId: id(100),
  cols: size,
  rows: size,
  cwd: z.string().max(4096).nullable().optional(),
  command: z.enum(TERMINAL_AGENTS).nullable().optional(),
  project: z.object({ id: z.string().min(1).max(100), name: z.string().max(500) }).nullable().optional(),
});

export const inputFrame = z.object({ type: z.literal("input"), sessionId: id(100), data: z.string() });
export const resizeFrame = z.object({ type: z.literal("resize"), sessionId: id(100), cols: size, rows: size });
export const closeFrame = z.object({ type: z.literal("close"), sessionId: id(100) });

export const openedFrame = z.object({ type: z.literal("opened"), sessionId: id(100) });
export const outputFrame = z.object({ type: z.literal("output"), sessionId: id(100), data: z.string() });
export const exitFrame = z.object({ type: z.literal("exit"), sessionId: id(100), code: z.number().int() });
export const errorFrame = z.object({
  type: z.literal("error"),
  sessionId: id(100).optional(),
  message: z.string().max(2000),
});

/** What a browser may send once signed in. */
export const browserFrame = z.discriminatedUnion("type", [
  authFrame,
  attachFrame,
  openFrame,
  inputFrame,
  resizeFrame,
  closeFrame,
]);

/** What a host may send once signed in. */
export const hostFrame = z.discriminatedUnion("type", [
  authFrame,
  helloFrame,
  openedFrame,
  outputFrame,
  exitFrame,
  errorFrame,
]);

export type BrowserFrame = z.infer<typeof browserFrame>;
export type HostFrame = z.infer<typeof hostFrame>;
export type OpenFrame = z.infer<typeof openFrame>;

/** Frames the relay itself sends. */
export type RelayFrame =
  | {
      type: "attached";
      hostId: string;
      name: string;
      platform: string;
      /** Which CLI token the computer signed in with, so the page can show it. */
      tokenId: string | null;
      tokenName: string | null;
      tokenCreatedAt: string | null;
    }
  | { type: "error"; sessionId?: string; message: string };

/** Close codes the relay uses (4000–4999 are free for applications). */
export const TERMINAL_CLOSE = {
  /** Bad or missing first frame, refused token. */
  unauthorized: 4401,
  /** The token expired or was revoked while connected. */
  expired: 4403,
  /** The same computer connected again; this older connection is dropped. */
  replaced: 4409,
  /** Another token's connection already holds this computer id. */
  hostIdInUse: 4412,
  /** The socket can't keep up (too much waiting to be written or handled). */
  overloaded: 1013,
  /** Too many connections for this person. */
  tooMany: 4429,
  /** Sent something that isn't allowed for its role. */
  protocol: 4400,
  /** The API is shutting down. */
  shutdown: 1001,
} as const;
