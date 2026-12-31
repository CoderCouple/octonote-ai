/**
 * `octonote sync <project> [dir]`: a project as a local folder, two ways
 * (see ../sync/engine.ts for what one sync does). --watch keeps it running:
 * local edits sync after a short pause, and Octonote is checked every
 * --interval seconds. With --git (or in a git repo) each sync that changed
 * something is committed, naming what changed; only the files that sync
 * wrote or moved are staged (never the rest of the repo, never the state).
 */
import { execFile } from "node:child_process";
import { watch, type FSWatcher } from "node:fs";
import { lstat, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { Command } from "commander";
import { resolveProject, type Ctx } from "../core/context.js";
import { CliError, usage } from "../core/errors.js";
import { emit, info, outputMode, reportError } from "../core/output.js";
import { action } from "../core/run.js";
import { sanitizeName, STATE_DIR } from "../sync/names.js";
import { syncOnce, type SyncReport } from "../sync/engine.js";

const run = promisify(execFile);

export interface SyncOptions {
  once?: boolean;
  watch?: boolean;
  interval?: string;
  git?: boolean;
}

export interface SyncResult extends SyncReport {
  ok: boolean;
  git?: { commit: string } | { error: string };
}

/** Where a project syncs by default: ~/Octonote/<project name>. */
export const defaultDir = (name: string) => path.join(os.homedir(), "Octonote", sanitizeName(name));

export function registerSync(program: Command) {
  program
    .command("sync")
    .description("Sync a project with a local folder, both ways: notes as .md, canvases and decks as JSON, folders as directories")
    .argument("<project>", "project id (ntb_…) or exact name")
    .argument("[dir]", "the folder (default: ~/Octonote/<project name>)")
    .option("--once", "sync once and exit (the default)")
    .option("--watch", "keep syncing: local edits after a short pause, Octonote every --interval seconds")
    .option("--interval <seconds>", "with --watch: how often to check Octonote", "30")
    .option("--git", "commit each sync that changed something (git init if needed; on by default in a git repo)")
    .option("--no-git", "never commit, even in a git repo")
    .action(
      action(async (ctx, ref: string, dirArg: string | undefined, opts: SyncOptions) => {
        if (opts.once && opts.watch) throw usage("Use one of --once or --watch.");
        const interval = Number(opts.interval ?? 30);
        if (!Number.isFinite(interval) || interval < 5) throw usage("--interval is in seconds, at least 5.");
        const project = await resolveProject(ctx, ref);
        const root = path.resolve(dirArg ?? defaultDir(project.name));
        const git = await gitMode(root, opts.git);
        if (!opts.watch) {
          const result = await syncAndCommit(ctx, project.id, root, git);
          emit(result, renderResult);
          if (!result.ok) process.exitCode = 1;
          return;
        }
        await watchFolder(ctx, project.id, root, git, interval * 1000);
      }),
    );
}

/** --git: commit (init if needed); --no-git: never; neither: commit when it's already a repo. */
async function gitMode(root: string, flag: boolean | undefined): Promise<"on" | "off"> {
  // With both --git and --no-git defined, commander leaves it undefined unless one is passed.
  if (flag === false) return "off";
  if (flag === true) return "on";
  try {
    await stat(path.join(root, ".git"));
    return "on";
  } catch {
    return "off";
  }
}

export async function syncAndCommit(ctx: Ctx, projectId: string, root: string, git: "on" | "off"): Promise<SyncResult> {
  const report = await syncOnce(ctx, projectId, root);
  const result: SyncResult = { ok: report.conflicts.length === 0 && report.errors.length === 0, ...report };
  if (git === "on" && changed(report)) result.git = await commit(root, report);
  return result;
}

const changed = (r: SyncReport) => r.pulled.length + r.pushed.length + r.created.length + r.renamed.length + r.conflicts.length > 0;

/** A commit message naming what changed: "octonote sync: pulled “Plan”, pushed “Arch”". */
export function commitMessage(r: SyncReport): string {
  const parts: string[] = [];
  const name = (i: { title: string; path: string }) => `“${i.title || i.path}”`;
  const say = (verb: string, items: { title: string; path: string }[]) => {
    if (items.length) parts.push(`${verb} ${items.slice(0, 3).map(name).join(", ")}${items.length > 3 ? ` and ${items.length - 3} more` : ""}`);
  };
  say("pulled", r.pulled);
  say("pushed", r.pushed);
  say("created", r.created);
  say("renamed", r.renamed);
  say("conflict in", r.conflicts);
  const lines = [
    ...r.pulled.map((i) => `- pulled ${i.kind} ${name(i)} (${i.path})`),
    ...r.pushed.map((i) => `- pushed ${i.kind} ${name(i)} (${i.path})`),
    ...r.created.map((i) => `- created ${i.kind} ${name(i)} (${i.path})`),
    ...r.renamed.map((i) => `- renamed ${i.kind} ${i.from} → ${i.path}${i.online ? " (online)" : ""}`),
    ...r.conflicts.map((i) => `- conflict: ${i.path} (online copy: ${i.onlinePath})`),
  ];
  return `octonote sync: ${parts.join("; ")}\n\n${lines.join("\n")}\n`;
}

async function commit(root: string, r: SyncReport): Promise<{ commit: string } | { error: string }> {
  const git = (...args: string[]) => run("git", args, { cwd: root });
  try {
    try {
      await stat(path.join(root, ".git"));
    } catch {
      await git("init", "-q");
    }
    // Only what this sync wrote or moved: never the rest of the repo (a code repo's
    // .env, say), and never the state (.octonote ignores itself).
    const paths = await stageable(root, r.touched, git);
    if (!paths.length) return { commit: "" };
    await git("add", "-A", "--", ...paths);
    // Nothing staged (e.g. a file written back unchanged): no empty commit.
    const staged = await git("diff", "--cached", "--name-only", "--", ...paths);
    if (!staged.stdout.trim()) return { commit: "" };
    // --only: anything else already staged in the repo stays staged, not committed.
    await git("commit", "-q", "--only", "-m", commitMessage(r), "--", ...paths);
    return { commit: (await git("rev-parse", "HEAD")).stdout.trim() };
  } catch (err) {
    return { error: err instanceof Error ? err.message.split("\n")[0]! : String(err) };
  }
}

/** The touched paths git can take: those on disk, plus old names git still tracks (a rename's other half). */
async function stageable(root: string, touched: string[], git: (...args: string[]) => Promise<{ stdout: string }>): Promise<string[]> {
  const paths = touched.filter((p) => !p.split("/").includes(STATE_DIR));
  const present: string[] = [];
  const gone: string[] = [];
  for (const p of paths) {
    try {
      await lstat(path.join(root, ...p.split("/")));
      present.push(p);
    } catch {
      gone.push(p);
    }
  }
  if (gone.length) {
    const tracked = (await git("ls-files", "-z", "--", ...gone)).stdout.split("\0").filter(Boolean);
    for (const p of gone) if (tracked.some((t) => t === p || t.startsWith(`${p}/`))) present.push(p);
  }
  return present;
}

function renderResult(r: SyncResult): string {
  const lines: string[] = [];
  const list = (label: string, items: { kind: string; path: string }[]) => {
    for (const i of items) lines.push(`${label} ${i.path}`);
  };
  list("↓", r.pulled);
  list("↑", r.pushed);
  list("+", r.created);
  for (const i of r.renamed) lines.push(`→ ${i.from} → ${i.path}${i.online ? " (renamed online)" : ""}`);
  for (const i of r.conflicts) lines.push(`! ${i.path} changed in both places: the online version is in ${i.onlinePath}. Merge, then delete that file.`);
  for (const i of r.deletedLocally) lines.push(`- ${i.path} was deleted here; it stays online (delete it in the app).`);
  for (const i of r.removedOnline) lines.push(`- ${i.path} was deleted online or left the project; the file stays.`);
  for (const e of r.errors) lines.push(`✗ ${e.path}: ${e.message} (${e.code})`);
  if (r.git && "commit" in r.git && r.git.commit) lines.push(`git: committed ${r.git.commit.slice(0, 7)}`);
  if (r.git && "error" in r.git) lines.push(`git: couldn't commit (${r.git.error})`);
  if (!lines.length) lines.push("Up to date.");
  return `${r.project.name} ⇄ ${r.dir}\n${lines.join("\n")}`;
}

/** Keeps syncing until interrupted; one sync at a time, one result per line in JSON mode. */
async function watchFolder(ctx: Ctx, projectId: string, root: string, git: "on" | "off", everyMs: number) {
  let running = false;
  let again = false;
  let stopped = false;
  let timer: NodeJS.Timeout | null = null;
  let debounce: NodeJS.Timeout | null = null;
  let watcher: FSWatcher | null = null;
  let resolveDone: () => void = () => {};
  const done = new Promise<void>((r) => (resolveDone = r));
  const stop = (code = 0) => {
    if (stopped) return;
    stopped = true;
    if (timer) clearInterval(timer);
    if (debounce) clearTimeout(debounce);
    watcher?.close();
    process.exitCode = code;
    resolveDone();
  };
  const tick = async () => {
    if (stopped) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      do {
        again = false;
        const result = await syncAndCommit(ctx, projectId, root, git);
        if (outputMode() === "json") process.stdout.write(`${JSON.stringify(result)}\n`);
        else if (changed(result) || result.errors.length || result.deletedLocally.length) emit(result, renderResult);
      } while (again);
    } catch (err) {
      // Sign-in and network trouble: say so and keep watching (the next tick retries).
      reportError(err);
      if (err instanceof CliError && ["UNAUTHORIZED", "NOT_LOGGED_IN", "SYNC_OTHER_PROJECT", "SYNC_STATE_INVALID"].includes(err.code)) stop(1);
    } finally {
      running = false;
    }
  };

  await tick();
  if (stopped) return;
  info(`Watching ${root} (Ctrl+C to stop).`);
  try {
    watcher = watch(root, { recursive: true }, (_event, file) => {
      const name = String(file ?? "");
      // Our own state, git's files and editors' swap files aren't edits.
      if (name.split(path.sep).some((p) => p === STATE_DIR || p === ".git") || /(~|\.swp|\.tmp)$/.test(name)) return;
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => void tick(), 1500);
    });
  } catch {
    info("This system can't watch folders; checking every interval instead.");
  }
  timer = setInterval(() => void tick(), everyMs);
  process.once("SIGINT", () => stop(0));
  process.once("SIGTERM", () => stop(0));
  await done;
}
