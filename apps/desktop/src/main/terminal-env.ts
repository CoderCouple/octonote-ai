/**
 * How a local terminal session starts: where it runs, its environment, which
 * program, and how the page's open() options are checked. Pure functions (the
 * file system and the platform are passed in) so the tests cover them.
 *
 * The page is our own origin, but its options are still treated as untrusted
 * input: the command is one of three names (never a string to run), sizes are
 * clamped, and the working directory must be an existing absolute directory.
 */
import * as path from "node:path";
import {
  AGENT_COMMANDS,
  type AgentCommand,
  type TerminalOpenOptions,
} from "../shared/contract";

export interface FsProbe {
  isDirectory(p: string): boolean;
  isExecutable(p: string): boolean;
}

export interface OpenRequest {
  cols: number;
  rows: number;
  cwd: string | null;
  command: AgentCommand | null;
  project: { id: string; name: string } | null;
}

function clampInt(
  v: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(v)));
}

/** Checks and normalises the page's open() options; throws on anything that isn't the contract's shape. */
export function parseOpenOptions(raw: unknown): OpenRequest {
  if (!raw || typeof raw !== "object")
    throw new Error("Invalid terminal options.");
  const o = raw as Partial<TerminalOpenOptions>;
  const command = o.command ?? null;
  if (command !== null && !AGENT_COMMANDS.includes(command))
    throw new Error("Unknown command.");
  const cwd = o.cwd ?? null;
  if (
    cwd !== null &&
    (typeof cwd !== "string" || cwd.length > 4096 || cwd.includes("\0"))
  ) {
    throw new Error("Invalid working directory.");
  }
  let project: OpenRequest["project"] = null;
  if (o.project) {
    const { id, name } = o.project;
    if (
      typeof id !== "string" ||
      typeof name !== "string" ||
      id.length > 100 ||
      name.length > 300
    ) {
      throw new Error("Invalid project.");
    }
    project = { id, name };
  }
  return {
    cols: clampInt(o.cols, 2, 1000, 80),
    rows: clampInt(o.rows, 1, 500, 24),
    cwd,
    command,
    project,
  };
}

/** A project name as a single folder name, or null when it can't be one safely ("..", slashes, empty). */
export function projectFolderName(name: string): string | null {
  const clean = name.replace(/[\u0000-\u001f]/g, "").trim();
  if (!clean || clean === "." || clean === ".." || /[/\\:]/.test(clean))
    return null;
  return clean;
}

/**
 * The session's working directory: the page's cwd when it is an existing
 * absolute directory, else the folder the app was started from (when it was
 * started from a terminal), else ~/Octonote/<project name> when that exists,
 * else home.
 */
export function resolveCwd(
  req: Pick<OpenRequest, "cwd" | "project">,
  home: string,
  fs: FsProbe,
  launchDir: string | null = null,
): string {
  if (req.cwd && path.isAbsolute(req.cwd) && fs.isDirectory(req.cwd))
    return req.cwd;
  if (launchDir && fs.isDirectory(launchDir)) return launchDir;
  const folder = req.project ? projectFolderName(req.project.name) : null;
  if (folder) {
    const dir = path.join(home, "Octonote", folder);
    if (fs.isDirectory(dir)) return dir;
  }
  return home;
}

/**
 * The folder the app was started from, or null when it was opened from the
 * Dock or Finder (whose working directory is "/"). pnpm runs scripts from the
 * package's folder, so the folder the person typed the command in is INIT_CWD.
 */
export function launchDirFrom(
  env: Record<string, string | undefined>,
  cwd: string,
): string | null {
  const dir = env.OCTONOTE_TERMINAL_DIR || env.INIT_CWD || cwd;
  if (!dir || !path.isAbsolute(dir) || dir === "/") return null;
  return dir;
}

/**
 * The session's environment: the app's own (with the login shell's PATH, since
 * apps started from the Dock get a bare one), minus Electron's internals, plus
 * terminal settings and OCTONOTE_PROJECT / OCTONOTE_AGENT. The CLI token is
 * never added here: the octonote CLI reads it from its own config.
 */
export function buildTerminalEnv(
  base: Record<string, string | undefined>,
  req: Pick<OpenRequest, "command" | "project">,
  opts: { path?: string | null; version: string },
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) {
    if (v === undefined) continue;
    if (k.startsWith("ELECTRON_") || k === "NODE_OPTIONS") continue;
    if (k === "OCTONOTE_PROJECT" || k === "OCTONOTE_AGENT") continue;
    env[k] = v;
  }
  if (opts.path) env.PATH = opts.path;
  env.TERM = "xterm-256color";
  env.COLORTERM = "truecolor";
  env.TERM_PROGRAM = "OctonoteDesktop";
  env.TERM_PROGRAM_VERSION = opts.version;
  if (!env.LANG) env.LANG = "en_US.UTF-8";
  if (req.project) env.OCTONOTE_PROJECT = req.project.id;
  if (req.command) env.OCTONOTE_AGENT = AGENT_IDS[req.command];
  return env;
}

/**
 * The agent id History and the review card know ("Claude Code for Sunil"),
 * not the command that starts it.
 */
export const AGENT_IDS: Record<AgentCommand, string> = { claude: "claude-code", codex: "codex", gemini: "gemini-cli" };

/** The program and arguments: the agent when one was asked for, else the user's shell (as a login shell). */
export function spawnTarget(
  command: AgentCommand | null,
  platform: NodeJS.Platform,
  env: Record<string, string>,
): { file: string; args: string[] } {
  if (platform === "win32") {
    const shell = env.COMSPEC || "cmd.exe";
    // Agents install as .cmd shims on Windows, which only cmd can run.
    return command
      ? { file: shell, args: ["/d", "/s", "/c", command] }
      : { file: shell, args: [] };
  }
  if (command) return { file: command, args: [] };
  return {
    file: env.SHELL || (platform === "darwin" ? "/bin/zsh" : "/bin/bash"),
    args: ["-l"],
  };
}

/** True when `name` is an executable on the PATH (with PATHEXT on Windows). */
export function findOnPath(
  name: string,
  pathValue: string | undefined,
  platform: NodeJS.Platform,
  fs: FsProbe,
  pathExt?: string,
): boolean {
  const sep = platform === "win32" ? ";" : ":";
  const exts =
    platform === "win32"
      ? (pathExt || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean)
      : [""];
  const join = platform === "win32" ? path.win32.join : path.posix.join;
  for (const dir of (pathValue ?? "").split(sep)) {
    if (!dir) continue;
    for (const ext of exts) {
      // Windows file names are case-insensitive, so ".CMD" finds claude.cmd.
      if (fs.isExecutable(join(dir, name + ext))) return true;
    }
  }
  return false;
}

/** Common install folders added to a PATH the login shell couldn't give us. */
export function fallbackPath(
  current: string | undefined,
  home: string,
): string {
  const extra = [
    "/opt/homebrew/bin",
    "/usr/local/bin",
    path.posix.join(home, ".local/bin"),
    path.posix.join(home, ".npm-global/bin"),
    path.posix.join(home, ".bun/bin"),
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin",
  ];
  const parts = (current ?? "").split(":").filter(Boolean);
  for (const p of extra) if (!parts.includes(p)) parts.push(p);
  return parts.join(":");
}

export const PATH_MARKER = "__OCTONOTE_PATH__";

/** The PATH between the markers a login shell printed (shells may print banners around it). */
export function parseShellPath(stdout: string): string | null {
  const start = stdout.indexOf(PATH_MARKER);
  const end = stdout.lastIndexOf(PATH_MARKER);
  if (start < 0 || end <= start) return null;
  const value = stdout.slice(start + PATH_MARKER.length, end).trim();
  return value || null;
}

/**
 * Splits terminal input into pieces of at most `maxBytes` UTF-8 bytes, never
 * inside a surrogate pair (so an emoji is never cut in half).
 */
export function splitInput(data: string, maxBytes: number): string[] {
  if (Buffer.byteLength(data) <= maxBytes) return data ? [data] : [];
  // A UTF-16 unit is at most 3 UTF-8 bytes (a surrogate pair is 4 bytes for 2 units).
  const units = Math.max(2, Math.floor(maxBytes / 3));
  const pieces: string[] = [];
  let start = 0;
  while (start < data.length) {
    let end = Math.min(start + units, data.length);
    const last = data.charCodeAt(end - 1);
    if (end < data.length && last >= 0xd800 && last <= 0xdbff) end -= 1;
    pieces.push(data.slice(start, end));
    start = end;
  }
  return pieces;
}
