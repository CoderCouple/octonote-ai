/**
 * The bridge the Octonote desktop app's preload script puts on `window`.
 * When it is there, terminals run on this computer through it instead of
 * going through the API's relay (see the terminal contract in the IDE plan).
 */
export type AgentCommand = "claude" | "codex" | "gemini";

export interface TerminalProject {
  id: string;
  name: string;
}

export interface DesktopTerminalOpenOptions {
  cols: number;
  rows: number;
  cwd?: string | null;
  command?: AgentCommand | null;
  project?: TerminalProject | null;
}

export interface OctonoteDesktopBridge {
  version: string;
  platform: string;
  terminal: {
    /** Starts a session and resolves with its id. */
    open(opts: DesktopTerminalOpenOptions): Promise<string>;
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

declare global {
  interface Window {
    octonoteDesktop?: OctonoteDesktopBridge;
  }
}

/**
 * The desktop bridge, or null in a normal browser (and on the server).
 * Checks the shape, so a stray global never passes for the app.
 */
export function getDesktopBridge(
  win: { octonoteDesktop?: unknown } | undefined = typeof window === "undefined" ? undefined : window,
): OctonoteDesktopBridge | null {
  const bridge = win?.octonoteDesktop as Partial<OctonoteDesktopBridge> | undefined;
  if (!bridge || typeof bridge !== "object") return null;
  const t = bridge.terminal;
  if (
    !t ||
    typeof t.open !== "function" ||
    typeof t.write !== "function" ||
    typeof t.resize !== "function" ||
    typeof t.close !== "function" ||
    typeof t.onData !== "function" ||
    typeof t.onExit !== "function"
  ) {
    return null;
  }
  return bridge as OctonoteDesktopBridge;
}
