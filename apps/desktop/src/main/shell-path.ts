/**
 * The PATH the user's terminal would have. An app opened from the Dock or
 * Finder inherits launchd's bare PATH (/usr/bin:/bin…), so claude, codex and
 * gemini (usually in ~/.local/bin, Homebrew or npm's folder) wouldn't be found.
 * We ask the login shell once, with a timeout, and fall back to common folders.
 */
import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import {
  fallbackPath,
  parseShellPath,
  PATH_MARKER,
  type FsProbe,
} from "./terminal-env";

let cached: Promise<string> | null = null;

function fromLoginShell(): Promise<string | null> {
  const shell =
    process.env.SHELL ||
    (process.platform === "darwin" ? "/bin/zsh" : "/bin/bash");
  return new Promise((resolve) => {
    execFile(
      shell,
      ["-ilc", `printf '%s' "${PATH_MARKER}$PATH${PATH_MARKER}"`],
      {
        timeout: 4000,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined },
      },
      (err, stdout) =>
        resolve(err && !stdout ? null : parseShellPath(String(stdout))),
    );
  });
}

/** The login shell's PATH (Windows: the app's own), cached for the app's lifetime. */
export function userPath(): Promise<string> {
  if (!cached) {
    cached =
      process.platform === "win32"
        ? Promise.resolve(process.env.PATH ?? process.env.Path ?? "")
        : fromLoginShell().then((p) =>
            fallbackPath(p ?? process.env.PATH, os.homedir()),
          );
  }
  return cached;
}

export const realFs: FsProbe = {
  isDirectory(p) {
    try {
      return fs.statSync(p).isDirectory();
    } catch {
      return false;
    }
  },
  isExecutable(p) {
    try {
      const st = fs.statSync(p);
      if (!st.isFile()) return false;
      if (process.platform === "win32") return true;
      fs.accessSync(p, fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  },
};
