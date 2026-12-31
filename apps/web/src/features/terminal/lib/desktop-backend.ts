/**
 * Terminals on this computer, through the desktop app's preload bridge.
 * Nothing leaves the machine: the bridge spawns the process itself.
 */
import type { OctonoteDesktopBridge } from "../desktop-bridge";
import { Emitter, type TerminalBackend, type TerminalOpenOptions } from "./backend";

export class DesktopBackend implements TerminalBackend {
  readonly kind = "desktop" as const;
  private readonly data = new Emitter<[string, string]>();
  private readonly exit = new Emitter<[string, number]>();
  private readonly error = new Emitter<[string, string | undefined]>();
  /** Only our own sessions: the bridge is shared with other windows' panels. */
  private readonly sessions = new Set<string>();
  private readonly unsubscribe: Array<() => void>;
  private disposed = false;

  constructor(private readonly bridge: OctonoteDesktopBridge) {
    this.unsubscribe = [
      bridge.terminal.onData((id, chunk) => {
        if (this.sessions.has(id)) this.data.emit(id, chunk);
      }),
      bridge.terminal.onExit((id, code) => {
        if (!this.sessions.delete(id)) return;
        this.exit.emit(id, code);
      }),
    ];
  }

  async open(opts: TerminalOpenOptions): Promise<string> {
    if (this.disposed) throw new Error("This terminal connection was closed.");
    try {
      const id = await this.bridge.terminal.open({
        cols: opts.cols,
        rows: opts.rows,
        cwd: opts.cwd ?? null,
        command: opts.command ?? null,
        project: opts.project ?? null,
      });
      this.sessions.add(id);
      return id;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Couldn't start the terminal.";
      this.error.emit(message, undefined);
      throw new Error(message);
    }
  }

  write(sessionId: string, data: string) {
    if (this.sessions.has(sessionId)) this.bridge.terminal.write(sessionId, data);
  }

  resize(sessionId: string, cols: number, rows: number) {
    if (this.sessions.has(sessionId)) this.bridge.terminal.resize(sessionId, cols, rows);
  }

  close(sessionId: string) {
    if (!this.sessions.delete(sessionId)) return;
    this.bridge.terminal.close(sessionId);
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
    for (const id of [...this.sessions]) this.close(id);
    for (const off of this.unsubscribe) off();
    this.data.clear();
    this.exit.clear();
    this.error.clear();
  }
}
