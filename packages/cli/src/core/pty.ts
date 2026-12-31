/**
 * node-pty, loaded only by `octonote connect`. It's an optional dependency
 * (a native module), so every other command works without it; when it's
 * missing or its build doesn't load we say so with PTY_UNAVAILABLE. The
 * small interface below is all the terminal host uses, which also lets
 * tests pass a fake.
 */
import { chmodSync, existsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { CliError } from "./errors.js";

export interface Pty {
  readonly pid: number;
  onData(cb: (data: string) => void): { dispose(): void };
  onExit(cb: (e: { exitCode: number; signal?: number }) => void): {
    dispose(): void;
  };
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(signal?: string): void;
  pause?(): void;
  resume?(): void;
}

export interface PtySpawnOptions {
  name: string;
  cols: number;
  rows: number;
  cwd: string;
  env: Record<string, string>;
}

export interface PtyModule {
  spawn(file: string, args: string[], options: PtySpawnOptions): Pty;
}

export type PtyLoader = () => Promise<PtyModule>;

const unavailable = (why: string) =>
  new CliError(
    `Terminals need node-pty, which ${why}.`,
    "PTY_UNAVAILABLE",
    {
      hint: "Reinstall with optional dependencies: npm install -g @octonote/cli (needs a C++ toolchain where no prebuilt binary exists).",
    },
  );

/**
 * Package managers that skip install scripts (pnpm by default) leave the
 * prebuilt spawn-helper without its execute bit, and every spawn then fails
 * with "posix_spawnp failed". Put it back, best effort.
 */
function fixSpawnHelper(entry: string) {
  const root = dirname(dirname(entry)); // …/node-pty/lib/index.js → …/node-pty
  for (const dir of [
    join(root, "prebuilds", `${process.platform}-${process.arch}`),
    join(root, "build", "Release"),
  ]) {
    const helper = join(dir, "spawn-helper");
    try {
      if (existsSync(helper) && !(statSync(helper).mode & 0o111))
        chmodSync(helper, 0o755);
    } catch {
      // Not ours to fix (read-only install); spawn reports the real error.
    }
  }
}

export const loadNodePty: PtyLoader = async () => {
  const require = createRequire(import.meta.url);
  let entry: string;
  try {
    entry = require.resolve("node-pty");
  } catch {
    throw unavailable("isn't installed");
  }
  if (process.platform !== "win32") fixSpawnHelper(entry);
  try {
    // A variable specifier, so TypeScript doesn't need node-pty's types.
    const name = "node-pty";
    const mod = (await import(name)) as PtyModule & { default?: PtyModule };
    const pty = typeof mod.spawn === "function" ? mod : mod.default;
    if (!pty || typeof pty.spawn !== "function")
      throw new Error("no spawn export");
    return pty;
  } catch (err) {
    throw unavailable(
      `didn't load on this computer (${err instanceof Error ? err.message : String(err)})`,
    );
  }
};
