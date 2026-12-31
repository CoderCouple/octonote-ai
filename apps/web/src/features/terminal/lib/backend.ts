/**
 * One interface for where a terminal runs: this computer through the desktop
 * app (DesktopBackend) or a computer running `octonote connect`, reached
 * through the API's relay (RelayBackend). The panel only talks to this.
 */
import type { DesktopTerminalOpenOptions } from "../desktop-bridge";

export type TerminalOpenOptions = DesktopTerminalOpenOptions;

export interface TerminalBackend {
  readonly kind: "desktop" | "relay";
  /** Starts a session; resolves with its id once the host has opened it. */
  open(opts: TerminalOpenOptions): Promise<string>;
  write(sessionId: string, data: string): void;
  resize(sessionId: string, cols: number, rows: number): void;
  close(sessionId: string): void;
  onData(cb: (sessionId: string, data: string) => void): () => void;
  /** A session ended. The code is -1 when the connection to its host was lost. */
  onExit(cb: (sessionId: string, code: number) => void): () => void;
  /** Something went wrong that isn't one session's exit (lost relay, refused attach). */
  onError(cb: (message: string, sessionId?: string) => void): () => void;
  /** Closes every session and lets go of the connection. */
  dispose(): void;
}

/** A tiny listener set, so both backends fan events out the same way. */
export class Emitter<A extends unknown[]> {
  private readonly listeners = new Set<(...args: A) => void>();

  on(cb: (...args: A) => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  emit(...args: A) {
    for (const cb of [...this.listeners]) cb(...args);
  }

  clear() {
    this.listeners.clear();
  }
}
