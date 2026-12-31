/**
 * Frames the browser exchanges with the terminal relay (`/terminal/ws`).
 * Mirrors the terminal contract; the relay and `octonote connect` speak the
 * same shapes. The relay never stores terminal data and caps frames at 64 KB.
 */
import type { AgentCommand, TerminalProject } from "../desktop-bridge";

/** The relay drops bigger frames (and may close the socket), so input is split well under this. */
export const TERMINAL_MAX_FRAME_BYTES = 64 * 1024;
/**
 * Characters per input frame, at most. Frames are still measured once built
 * (`inputFrames`): JSON escapes a control character as `\u00XX` (6 bytes), so
 * pasted ANSI can be far bigger than its length.
 */
export const TERMINAL_INPUT_CHUNK = 16 * 1024;
/** The relay allows this many sessions per host. */
export const TERMINAL_MAX_SESSIONS_PER_HOST = 8;

/** A computer running `octonote connect`, as GET /terminal/hosts lists it. */
export interface TerminalHost {
  hostId: string;
  name: string;
  platform: string;
  connectedAt: string;
}

export type BrowserFrame =
  | { type: "auth"; token: string }
  | { type: "attach"; hostId: string }
  | {
      type: "open";
      sessionId: string;
      cols: number;
      rows: number;
      cwd?: string | null;
      command?: AgentCommand | null;
      project?: TerminalProject | null;
    }
  | { type: "input"; sessionId: string; data: string }
  | { type: "resize"; sessionId: string; cols: number; rows: number }
  | { type: "close"; sessionId: string };

export type HostFrame =
  /** The relay's answer to `attach`. */
  | { type: "attached"; hostId: string }
  | { type: "opened"; sessionId: string }
  | { type: "output"; sessionId: string; data: string }
  | { type: "exit"; sessionId: string; code: number }
  | { type: "error"; sessionId?: string; message: string };

/** Parses one frame from the relay; anything malformed is null and ignored. */
export function parseHostFrame(raw: unknown): HostFrame | null {
  if (typeof raw !== "string") return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const f = value as Record<string, unknown>;
  const sessionId = typeof f.sessionId === "string" ? f.sessionId : undefined;
  switch (f.type) {
    case "attached":
      return typeof f.hostId === "string" ? { type: "attached", hostId: f.hostId } : null;
    case "opened":
      return sessionId ? { type: "opened", sessionId } : null;
    case "output":
      return sessionId && typeof f.data === "string" ? { type: "output", sessionId, data: f.data } : null;
    case "exit":
      return sessionId ? { type: "exit", sessionId, code: typeof f.code === "number" ? f.code : -1 } : null;
    case "error":
      return {
        type: "error",
        sessionId,
        message: typeof f.message === "string" && f.message ? f.message : "Something went wrong.",
      };
    default:
      return null;
  }
}

type InputFrame = Extract<BrowserFrame, { type: "input" }>;

/**
 * Splits input into `input` frames whose encoded JSON stays under `maxBytes`,
 * never cutting a surrogate pair in two.
 */
export function inputFrames(sessionId: string, data: string, maxBytes = TERMINAL_MAX_FRAME_BYTES - 1024): InputFrame[] {
  const encoder = new TextEncoder();
  const frames: InputFrame[] = [];
  let i = 0;
  while (i < data.length) {
    let size = Math.min(TERMINAL_INPUT_CHUNK, data.length - i);
    for (;;) {
      let end = i + size;
      // A high surrogate at the end goes with its pair into the next frame.
      if (end < data.length && size > 1 && isHighSurrogate(data.charCodeAt(end - 1))) end -= 1;
      const frame: InputFrame = { type: "input", sessionId, data: data.slice(i, end) };
      if (size <= 2 || encoder.encode(JSON.stringify(frame)).length <= maxBytes) {
        frames.push(frame);
        i = end;
        break;
      }
      size = Math.floor(size / 2);
    }
  }
  return frames;
}

function isHighSurrogate(code: number) {
  return code >= 0xd800 && code <= 0xdbff;
}

/** `https://api…` → `wss://api…/terminal/ws`. */
export function relaySocketUrl(apiUrl: string): string {
  const base = apiUrl.replace(/\/+$/, "").replace(/^http(s?):\/\//i, (_m, s: string) => `ws${s}://`);
  return `${base}/terminal/ws`;
}
