/**
 * Frames the browser exchanges with the terminal relay (`/terminal/ws`).
 * Mirrors the terminal contract; the relay and `octonote connect` speak the
 * same shapes. The relay never stores terminal data and caps frames at 64 KB.
 */
import type { AgentCommand, TerminalProject } from "../desktop-bridge";

/** The relay drops bigger frames, so input is split well under this. */
export const TERMINAL_MAX_FRAME_BYTES = 64 * 1024;
/** Characters per input frame: even at 3 bytes a character, that fits a frame. */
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

/** `https://api…` → `wss://api…/terminal/ws`. */
export function relaySocketUrl(apiUrl: string): string {
  const base = apiUrl.replace(/\/+$/, "").replace(/^http(s?):\/\//i, (_m, s: string) => `ws${s}://`);
  return `${base}/terminal/ws`;
}
