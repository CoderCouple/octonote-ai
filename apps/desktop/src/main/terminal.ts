/**
 * Local terminal sessions for the IDE page, on node-pty. Each session belongs
 * to the window (webContents) that opened it: output goes only there, and the
 * sessions end when that page reloads, navigates away or closes.
 *
 * node-pty is an optional native dependency; when it is missing (or built for
 * the wrong Electron) open() fails with a clear message instead of crashing.
 */
import { randomUUID } from "node:crypto";
import * as os from "node:os";
import { MAX_INPUT_BYTES, MAX_SESSIONS } from "../shared/contract";
import { realFs, userPath } from "./shell-path";
import {
  buildTerminalEnv,
  parseOpenOptions,
  resolveCwd,
  spawnTarget,
} from "./terminal-env";

type Pty = import("node-pty").IPty;
type PtyModule = typeof import("node-pty");

export interface SessionSink {
  id: number;
  isDestroyed(): boolean;
  send(channel: string, ...args: unknown[]): void;
}

let ptyModule: PtyModule | null | undefined;

function loadPty(): PtyModule | null {
  if (ptyModule === undefined) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      ptyModule = require("node-pty") as PtyModule;
    } catch (err) {
      console.error("[terminal] node-pty failed to load:", err);
      ptyModule = null;
    }
  }
  return ptyModule;
}

interface Session {
  pty: Pty;
  owner: SessionSink;
}

export class TerminalManager {
  private sessions = new Map<string, Session>();

  constructor(
    private readonly channels: { data: string; exit: string },
    private readonly version: string,
  ) {}

  async open(owner: SessionSink, rawOpts: unknown): Promise<string> {
    const req = parseOpenOptions(rawOpts);
    if (this.sessions.size >= MAX_SESSIONS) {
      throw new Error(
        `At most ${MAX_SESSIONS} terminals can be open at once. Close one first.`,
      );
    }
    const pty = loadPty();
    if (!pty) {
      throw new Error(
        "Terminals aren't available: node-pty isn't installed for this build. Reinstall Octonote, or run `pnpm --filter @octonote/desktop rebuild:native` when developing.",
      );
    }
    const home = os.homedir();
    const env = buildTerminalEnv(process.env, req, {
      path: await userPath(),
      version: this.version,
    });
    const { file, args } = spawnTarget(req.command, process.platform, env);
    const id = randomUUID();
    let proc: Pty;
    try {
      proc = pty.spawn(file, args, {
        name: "xterm-256color",
        cols: req.cols,
        rows: req.rows,
        cwd: resolveCwd(req, home, realFs),
        env,
      });
    } catch (err) {
      const what = req.command ?? "your shell";
      throw new Error(
        `Couldn't start ${what}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    this.sessions.set(id, { pty: proc, owner });
    proc.onData((data) => {
      if (!owner.isDestroyed()) owner.send(this.channels.data, id, data);
    });
    proc.onExit(({ exitCode }) => {
      this.sessions.delete(id);
      if (!owner.isDestroyed()) owner.send(this.channels.exit, id, exitCode);
    });
    return id;
  }

  /** The session, only when `owner` opened it (one window can't type into another's terminal). */
  private owned(owner: SessionSink, id: unknown): Session | null {
    if (typeof id !== "string") return null;
    const s = this.sessions.get(id);
    return s && s.owner.id === owner.id ? s : null;
  }

  write(owner: SessionSink, id: unknown, data: unknown): void {
    if (typeof data !== "string" || Buffer.byteLength(data) > MAX_INPUT_BYTES)
      return;
    this.owned(owner, id)?.pty.write(data);
  }

  resize(owner: SessionSink, id: unknown, cols: unknown, rows: unknown): void {
    const s = this.owned(owner, id);
    if (!s || typeof cols !== "number" || typeof rows !== "number") return;
    if (!Number.isFinite(cols) || !Number.isFinite(rows)) return;
    try {
      s.pty.resize(
        Math.min(1000, Math.max(2, Math.floor(cols))),
        Math.min(500, Math.max(1, Math.floor(rows))),
      );
    } catch {
      // The process may have just exited.
    }
  }

  close(owner: SessionSink, id: unknown): void {
    const s = this.owned(owner, id);
    if (!s) return;
    this.sessions.delete(id as string);
    kill(s.pty);
  }

  /** Ends every session a window opened (it reloaded, navigated away or closed). */
  closeAllFor(ownerId: number): void {
    for (const [id, s] of this.sessions) {
      if (s.owner.id !== ownerId) continue;
      this.sessions.delete(id);
      kill(s.pty);
    }
  }

  closeAll(): void {
    for (const s of this.sessions.values()) kill(s.pty);
    this.sessions.clear();
  }
}

function kill(p: Pty): void {
  try {
    p.kill();
  } catch {
    // Already gone.
  }
}
