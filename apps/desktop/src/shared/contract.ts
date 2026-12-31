/**
 * The bridge the preload script puts on `window.octonoteDesktop`. It must stay
 * exactly the shape the web app declares in
 * apps/web/src/features/terminal/desktop-bridge.ts (the IDE terminal contract):
 * the web uses it instead of the terminal relay when it is present.
 */

export type AgentCommand = "claude" | "codex" | "gemini";

export const AGENT_COMMANDS: readonly AgentCommand[] = [
  "claude",
  "codex",
  "gemini",
];

export interface TerminalOpenOptions {
  cols: number;
  rows: number;
  cwd?: string | null;
  command?: AgentCommand | null;
  project?: { id: string; name: string } | null;
}

export interface OctonoteDesktopBridge {
  version: string;
  platform: string;
  terminal: {
    open(opts: TerminalOpenOptions): Promise<string>;
    write(id: string, data: string): void;
    resize(id: string, cols: number, rows: number): void;
    close(id: string): void;
    onData(cb: (id: string, data: string) => void): () => void;
    onExit(cb: (id: string, code: number) => void): () => void;
  };
  agents: {
    detect(): Promise<{ claude: boolean; codex: boolean; gemini: boolean }>;
  };
}

/** IPC channel names shared by main and preload. */
export const IPC = {
  open: "octonote:terminal:open",
  write: "octonote:terminal:write",
  resize: "octonote:terminal:resize",
  close: "octonote:terminal:close",
  data: "octonote:terminal:data",
  exit: "octonote:terminal:exit",
  detect: "octonote:agents:detect",
} as const;

/** Command-line switches main passes to the preload (sandboxed preloads can read process.argv). */
export const ARG_ORIGIN = "--octonote-web-origin=";
export const ARG_VERSION = "--octonote-version=";

/**
 * Same caps as the terminal relay: input goes to the pty in pieces of at most
 * 64 KB, at most 8 sessions. Over local IPC a bigger write (a large paste) is
 * split into those pieces rather than dropped; only writes over
 * MAX_LOCAL_WRITE_BYTES are refused, as a guard against a runaway page.
 */
export const MAX_INPUT_BYTES = 64 * 1024;
export const MAX_LOCAL_WRITE_BYTES = 4 * 1024 * 1024;
export const MAX_SESSIONS = 8;
