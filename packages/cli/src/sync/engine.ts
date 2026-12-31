/**
 * One two-way sync of a project with a local folder (`octonote sync`).
 *
 *   <project>/
 *     README.md                  what this folder is, for agents
 *     .octonote/state.json       path ↔ id, last-synced revision + hash
 *     Plan.md                    a note (front matter: octonote id + revision)
 *     Architecture.canvas.json   a canvas: the octodraw document, as stored
 *     Talk.deck.json             a deck: its document, as stored
 *     Q1/                        a folder of the project
 *       Auth flow/               a stack: note.md + canvas.canvas.json + .stack
 *
 * Online changes are pulled when the item's revision moved; local edits are
 * pushed with `baseRevision`. Changed in both places (or a 409
 * STALE_REVISION) keeps both: the online copy goes next to the file as
 * "<name> (online).md" and the item waits until that file is deleted. New
 * local files become items; deletions on either side are only reported.
 * Only the public API is used.
 */
import { lstat, mkdir, readdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Ctx } from "../core/context.js";
import { CliError } from "../core/errors.js";
import { folderTree, type FolderRow, type TreeNode } from "../core/folders.js";
import { parseFrontMatter, withFrontMatter } from "../core/frontmatter.js";
import { appUrl } from "../core/refs.js";
import {
  baseOf,
  classify,
  dirOf,
  EXT,
  joinRel,
  NameSpace,
  onlineName,
  README,
  sanitizeName,
  STACK_CANVAS,
  STACK_MARKER,
  STACK_NOTE,
  STATE_DIR,
  type FileKind,
} from "./names.js";
import { SYNC_README, SYNC_README_MARK } from "./readme.js";
import { emptyState, isSafeRel, jsonHash, loadState, saveState, sha, type FileState, type StackState, type SyncState } from "./state.js";

export interface SyncedItem {
  kind: FileKind | "stack" | "folder";
  id: string;
  title: string;
  path: string;
}

export interface SyncReport {
  project: { id: string; name: string; url: string };
  dir: string;
  /** Online changes written to the folder (new items included). */
  pulled: SyncedItem[];
  /** Local edits saved online. */
  pushed: SyncedItem[];
  /** New local files and folders, now items of the project. */
  created: SyncedItem[];
  /** Renamed or moved, with where it was. `online: true` when the change came from Octonote. */
  renamed: (SyncedItem & { from: string; online: boolean })[];
  /** Changed in both places: the online copy is at `onlinePath`; delete it once you've merged. */
  conflicts: (SyncedItem & { onlinePath: string })[];
  /** Files deleted here; not deleted online (delete them in the app). */
  deletedLocally: SyncedItem[];
  /** Deleted online or taken out of the project; the local files stay. */
  removedOnline: SyncedItem[];
  /** Files that couldn't be synced, with a stable code. */
  errors: { path: string; code: string; message: string }[];
  /** Every path this sync wrote, moved or renamed (what a --git commit stages). */
  touched: string[];
}

interface Entry {
  id: string;
  title?: string;
  name?: string;
  folderId?: string | null;
  updatedAt?: string;
}

interface Contents {
  project: { id: string; name: string; workspaceId?: string };
  notes: Entry[];
  canvases: Entry[];
  stacks?: Entry[];
  decks?: Entry[];
  folders?: FolderRow[];
}

/** A note, canvas or deck as fetched: its revision and, when asked for, its file text. */
interface Remote {
  revision: number;
  title: string;
  updatedAt?: string;
  /** What the file holds (note markdown without front matter; JSON text for the others). */
  text?: string;
}

const ROUTE: Record<FileKind, string> = { note: "pages", canvas: "canvases", deck: "decks" };
const APP_KIND = { note: "page", canvas: "canvas", deck: "deck" } as const;

/** The file's content as the hash sees it. */
export function contentHash(kind: FileKind, text: string): string {
  return kind === "note" ? sha(parseFrontMatter(text).body) : jsonHash(text);
}

/** The hash a file holding this online version would have. */
const remoteHash = (kind: FileKind, r: Remote) => contentHash(kind, kind === "note" ? withFrontMatter({ octonote: "x" }, r.text ?? "") : (r.text ?? ""));

const keeps = (base: string, title: string) => {
  const want = sanitizeName(title).toLowerCase();
  const b = base.toLowerCase();
  return b === want || (b.startsWith(`${want} (`) && /^ \(\d+\)$/.test(b.slice(want.length)));
};

const linked = (rel: string) =>
  new CliError(`${rel} is a symbolic link (or inside one that leads out of the folder); sync never follows links.`, "SYMLINK_SKIPPED");

/** What's in the folder before anything is written. */
interface Snapshot {
  files: Set<string>;
  /** Plain directories (folders of the project). */
  dirs: Set<string>;
  /** Directories with a .stack marker → the stack id in it (null: a new stack). */
  stackDirs: Map<string, string | null>;
  /** Links that look like items or folders: never followed, reported. */
  links: string[];
}

async function snapshot(root: string): Promise<Snapshot> {
  const snap: Snapshot = { files: new Set(), dirs: new Set(), stackDirs: new Map(), links: [] };
  const walk = async (rel: string) => {
    const entries = await readdir(path.join(root, rel), { withFileTypes: true });
    for (const e of entries) {
      // Hidden files and folders (.octonote, .git, .DS_Store) are never items.
      if (e.name.startsWith(".")) continue;
      const child = joinRel(rel, e.name);
      if (e.isSymbolicLink()) {
        // A link could take the sync out of the folder (to ~/.ssh, say): never read or written.
        if (!(!rel && e.name === README)) snap.links.push(child);
        continue;
      }
      if (e.isDirectory()) {
        if (e.name === "node_modules") continue;
        const markerPath = path.join(root, child, STACK_MARKER);
        const markerInfo = await lstat(markerPath).catch(() => null);
        const marker = markerInfo?.isFile() ? await readFile(markerPath, "utf8") : null;
        if (marker !== null) {
          snap.stackDirs.set(child, markerId(marker));
          continue;
        }
        snap.dirs.add(child);
        await walk(child);
      } else if (e.isFile()) {
        if (!rel && e.name === README) continue;
        if (classify(e.name)) snap.files.add(child);
      }
    }
  };
  await walk("");
  return snap;
}

function markerId(text: string): string | null {
  try {
    const id = (JSON.parse(text) as { octonote?: unknown }).octonote;
    return typeof id === "string" && /^(stk|prj)_/.test(id) ? id : null;
  } catch {
    return null;
  }
}

const markerText = (id: string) => `${JSON.stringify({ octonote: id })}\n`;

export async function syncOnce(ctx: Ctx, projectId: string, dir: string): Promise<SyncReport> {
  const root = path.resolve(dir);
  const c = await ctx.api.get<Contents>(`/projects/${projectId}`);
  await mkdir(root, { recursive: true });
  if ((await lstat(path.join(root, STATE_DIR)).catch(() => null))?.isSymbolicLink())
    throw new CliError(`${path.join(root, STATE_DIR)} is a symbolic link; sync keeps its state only in the folder itself.`, "SYNC_STATE_INVALID");
  const loaded = await loadState(root);
  if (loaded && loaded.projectId !== c.project.id)
    throw new CliError(`${root} is synced with another project (${loaded.projectName}).`, "SYNC_OTHER_PROJECT", {
      hint: "Pick another folder for this project, or run sync with that project.",
    });
  const state: SyncState = loaded ?? emptyState(c.project.id, c.project.name, ctx.config.apiUrl);
  state.projectName = c.project.name;
  const s = new Syncer(ctx, root, await realpath(root), state, c);
  return s.run();
}

class Syncer {
  readonly report: SyncReport;
  private folders: FolderRow[];
  /** Folder id → directory, this sync. */
  private folderDir = new Map<string, string>();
  /** Directory → its NameSpace of claimed names. */
  private spaces = new Map<string, NameSpace>();
  private wsId: string | null = null;

  constructor(
    private readonly ctx: Ctx,
    private readonly root: string,
    /** The folder with links resolved: everything read or written must really be under it. */
    private readonly realRoot: string,
    private readonly state: SyncState,
    private readonly c: Contents,
  ) {
    this.folders = c.folders ?? [];
    this.report = {
      project: { id: c.project.id, name: c.project.name, url: appUrl(ctx.config.webUrl, "project", c.project.id) },
      dir: root,
      pulled: [],
      pushed: [],
      created: [],
      renamed: [],
      conflicts: [],
      deletedLocally: [],
      removedOnline: [],
      errors: [],
      touched: [],
    };
  }

  /** The absolute path of `rel`; refused when it would lead out of the folder (a tampered state). */
  private abs(rel: string) {
    const p = path.resolve(this.root, ...rel.split("/"));
    if (!isSafeRel(rel) || !p.startsWith(this.root + path.sep))
      throw new CliError(`${rel} isn't a path inside the synced folder.`, "SYNC_STATE_INVALID");
    return p;
  }

  /**
   * `rel` checked before it's read or written: not a link, and the nearest
   * directory that exists on its way really is inside the folder (a linked
   * directory would take the read or write somewhere else).
   */
  private async inspect(rel: string) {
    const abs = this.abs(rel);
    const info = await lstat(abs).catch(() => null);
    if (info?.isSymbolicLink()) throw linked(rel);
    let dir = path.dirname(abs);
    for (;;) {
      const real = await realpath(dir).catch(() => null);
      if (real !== null) {
        if (real !== this.realRoot && !real.startsWith(this.realRoot + path.sep)) throw linked(rel);
        break;
      }
      if (dir === this.root || path.dirname(dir) === dir) break;
      dir = path.dirname(dir);
    }
    return { abs, info };
  }

  private async exists(rel: string) {
    return (await lstat(this.abs(rel)).catch(() => null)) !== null;
  }

  /** A file's text; null when it's missing. Links and non-files are refused. */
  private async read(rel: string): Promise<string | null> {
    const { abs, info } = await this.inspect(rel);
    if (!info) return null;
    if (!info.isFile()) throw new CliError(`${rel} isn't a file.`, "NOT_A_FILE");
    return readFile(abs, "utf8");
  }

  /**
   * Writes through a temp file renamed into place: a link at `rel` is
   * replaced, never followed, and nothing ever sees half a file.
   */
  private async write(rel: string, text: string) {
    const { abs, info } = await this.inspect(rel);
    if (info && !info.isFile()) throw new CliError(`${rel} isn't a file.`, "NOT_A_FILE");
    await mkdir(path.dirname(abs), { recursive: true });
    const tmp = path.join(path.dirname(abs), `.${path.basename(abs)}.${process.pid}.tmp`);
    await rm(tmp, { force: true });
    await writeFile(tmp, text, { flag: "wx" });
    await rename(tmp, abs);
    this.touch(rel);
  }

  /**
   * Writes only if the file still holds `expected` (null: still missing), so
   * an edit made while this sync was talking to Octonote is never lost.
   * False when it changed meanwhile.
   */
  private async replace(rel: string, expected: string | null, text: string): Promise<boolean> {
    if ((await this.read(rel)) !== expected) return false;
    await this.write(rel, text);
    return true;
  }

  /** Renames a file or directory in the folder (neither end may lead out of it). */
  private async move(from: string, to: string) {
    await this.inspect(from);
    const { abs } = await this.inspect(to);
    await mkdir(path.dirname(abs), { recursive: true });
    await rename(this.abs(from), abs);
    this.touch(from);
    this.touch(to);
  }

  private touch(rel: string) {
    if (!this.report.touched.includes(rel)) this.report.touched.push(rel);
  }

  /** The state as it is now: saved after every change online, so a sync cut short never repeats one. */
  private async checkpoint() {
    await saveState(this.root, this.state);
  }

  private space(dir: string) {
    let ns = this.spaces.get(dir);
    if (!ns) {
      ns = new NameSpace(dir ? [] : [README, STATE_DIR]);
      this.spaces.set(dir, ns);
    }
    return ns;
  }

  private async workspace() {
    return (this.wsId ??= this.c.project.workspaceId ?? (await this.ctx.workspaceId()));
  }

  async run(): Promise<SyncReport> {
    let finished = false;
    try {
      await this.body();
      finished = true;
    } finally {
      // Saved even when the sync stops partway (a dropped connection, say), so
      // what it already did online is never done again or taken for a conflict.
      if (finished) {
        // Moves made here are followed now; cut short, they're followed next time.
        for (const st of Object.values(this.state.items)) delete (st as { localMoved?: boolean }).localMoved;
        for (const st of Object.values(this.state.stacks)) delete (st as { localMoved?: boolean }).localMoved;
        this.state.lastSyncAt = new Date().toISOString();
      }
      await saveState(this.root, this.state);
    }
    return this.report;
  }

  private async body() {
    await this.layOutFolders();
    const snap = await snapshot(this.root);
    // Files the state or this sync already accounts for; whatever's left is new.
    const claimed = new Set<string>();
    for (const st of Object.values(this.state.items)) {
      claimed.add(st.path);
      if (st.conflict) claimed.add(st.conflict.path);
    }
    const tracked = new Set([...claimed, ...Object.values(this.state.stacks).map((st) => st.path)]);
    // Links at tracked paths are reported where the item syncs; the rest here.
    for (const link of snap.links)
      if (!tracked.has(link)) this.report.errors.push({ path: link, code: "SYMLINK_SKIPPED", message: linked(link).message });
    await this.createLocalFolders(snap);
    await this.matchMovedFiles(snap, claimed);
    this.seedNames(snap);

    const remoteFiles: { kind: FileKind; e: Entry }[] = [
      ...this.c.notes.map((e) => ({ kind: "note" as const, e })),
      ...this.c.canvases.map((e) => ({ kind: "canvas" as const, e })),
      ...(this.c.decks ?? []).map((e) => ({ kind: "deck" as const, e })),
    ];
    const stacks = this.c.stacks ?? [];
    const seen = new Set<string>();

    // Names first, so every item knows its path before anything is written: kept names, then new ones.
    const target = new Map<string, string>();
    const desiredDir = (folderId?: string | null) => (folderId ? (this.folderDir.get(folderId) ?? "") : "");
    const pending: (() => void)[] = [];
    for (const { kind, e } of remoteFiles) {
      const st = this.state.items[e.id];
      const dir = desiredDir(e.folderId);
      const title = e.title ?? "";
      if (st && !st.removedOnline && (st as FileState & { localMoved?: boolean }).localMoved) {
        target.set(e.id, st.path);
        this.space(dirOf(st.path)).add(baseOf(st.path));
      } else if (st && dirOf(st.path) === dir && classify(baseOf(st.path))?.kind === kind && keeps(classify(baseOf(st.path))!.base, title)) {
        target.set(e.id, st.path);
        this.space(dir).add(baseOf(st.path));
      } else pending.push(() => target.set(e.id, joinRel(dir, this.space(dir).claim(sanitizeName(title), EXT[kind]))));
    }
    for (const e of stacks) {
      const st = this.state.stacks[e.id];
      const dir = desiredDir(e.folderId);
      const name = e.name ?? e.title ?? "";
      if (st && (st as StackState & { localMoved?: boolean }).localMoved) {
        target.set(e.id, st.path);
        this.space(dirOf(st.path)).add(baseOf(st.path));
      } else if (st && dirOf(st.path) === dir && keeps(baseOf(st.path), name)) {
        target.set(e.id, st.path);
        this.space(dir).add(baseOf(st.path));
      } else pending.push(() => target.set(e.id, joinRel(dir, this.space(dir).claim(sanitizeName(name)))));
    }
    for (const p of pending) p();

    for (const { kind, e } of remoteFiles) {
      seen.add(e.id);
      await this.guard(target.get(e.id)!, () => this.syncFile(kind, e, target.get(e.id)!));
    }
    for (const e of stacks) {
      seen.add(e.id);
      await this.guard(target.get(e.id)!, () => this.syncStack(e, target.get(e.id)!));
    }
    await this.markRemoved(seen);
    await this.createNewLocal(snap, claimed);
    await this.guard(README, () => this.writeReadme());
  }

  /** One item's failure is reported and the rest carry on; sign-in and network failures stop the sync. */
  private async guard(rel: string, fn: () => Promise<void>) {
    try {
      await fn();
    } catch (err) {
      if (err instanceof CliError && !["UNAUTHORIZED", "NETWORK", "NOT_LOGGED_IN"].includes(err.code))
        this.report.errors.push({ path: rel, code: err.code, message: err.message });
      else throw err;
    }
  }

  // ---------------------------------------------------------------- folders

  /** Each folder's directory (renamed folders renamed on disk too), created when missing. */
  private async layOutFolders() {
    const walk = async (nodes: readonly TreeNode[], parentDir: string) => {
      for (const n of nodes) {
        const f = n.folder;
        const old = this.state.folders[f.id];
        const ns = this.space(parentDir);
        const name = old && dirOf(old) === parentDir && keeps(baseOf(old), f.name) && !ns.has(baseOf(old)) ? baseOf(old) : ns.claim(sanitizeName(f.name));
        ns.add(name);
        const dir = joinRel(parentDir, name);
        if (old && old !== dir && (await this.exists(old)) && !(await this.exists(dir))) {
          await this.move(old, dir);
          this.movePrefix(old, dir);
          this.report.renamed.push({ kind: "folder", id: f.id, title: f.name, path: dir, from: old, online: true });
        }
        await this.inspect(dir);
        await mkdir(this.abs(dir), { recursive: true });
        this.folderDir.set(f.id, dir);
        this.state.folders[f.id] = dir;
        await walk(n.children, dir);
      }
    };
    await walk(folderTree(this.folders), "");
    const live = new Set(this.folders.map((f) => f.id));
    for (const id of Object.keys(this.state.folders)) if (!live.has(id)) delete this.state.folders[id];
  }

  /** Every path in the state under `from/` now under `to/`. */
  private movePrefix(from: string, to: string) {
    const move = (p: string) => (p === from ? to : p.startsWith(`${from}/`) ? `${to}${p.slice(from.length)}` : p);
    for (const st of Object.values(this.state.items)) {
      st.path = move(st.path);
      if (st.conflict) st.conflict.path = move(st.conflict.path);
    }
    for (const st of Object.values(this.state.stacks)) st.path = move(st.path);
    for (const [id, p] of Object.entries(this.state.folders)) this.state.folders[id] = move(p);
  }

  /** Directories made here become folders of the project (parents first). */
  private async createLocalFolders(snap: Snapshot) {
    const known = new Set(this.folderDir.values());
    const byDir = new Map([...this.folderDir].map(([id, dir]) => [dir, id]));
    const fresh = [...snap.dirs].filter((d) => !known.has(d)).sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
    for (const dir of fresh) {
      const parent = dirOf(dir);
      const parentId = parent ? byDir.get(parent) : null;
      if (parent && !parentId) continue; // its parent failed
      await this.guard(dir, async () => {
        const f = await this.ctx.api.post<FolderRow>(`/projects/${this.c.project.id}/folders`, {
          name: baseOf(dir).slice(0, 120),
          parentId: parentId ?? null,
        });
        this.folders.push(f);
        this.folderDir.set(f.id, dir);
        byDir.set(dir, f.id);
        this.state.folders[f.id] = dir;
        this.space(parent).add(baseOf(dir));
        this.report.created.push({ kind: "folder", id: f.id, title: f.name, path: dir });
      });
    }
  }

  private folderIdOf(dir: string): string | null {
    for (const [id, d] of this.folderDir) if (d === dir) return id;
    return null;
  }

  // --------------------------------------------------- moves made locally

  /**
   * Files renamed or moved here: a note by the id in its front matter, a
   * canvas or deck by its unchanged content, a stack by its marker. They keep
   * their new path, and the sync renames / moves the item online.
   */
  private async matchMovedFiles(snap: Snapshot, claimed: Set<string>) {
    const remoteIds = new Set([...this.c.notes, ...this.c.canvases, ...(this.c.decks ?? [])].map((e) => e.id));
    const missing = new Map<string, FileState & { id: string }>();
    for (const [id, st] of Object.entries(this.state.items))
      if (!st.stackId && !(await this.exists(st.path))) missing.set(id, { ...st, id });
    for (const file of snap.files) {
      if (claimed.has(file)) continue;
      const kind = classify(baseOf(file))!.kind;
      let text: string;
      try {
        text = (await this.read(file)) ?? "";
      } catch (err) {
        if (!(err instanceof CliError)) throw err;
        this.report.errors.push({ path: file, code: err.code, message: err.message });
        claimed.add(file);
        continue;
      }
      if (kind === "note") {
        const id = parseFrontMatter(text).data.octonote;
        if (!id || !/^pag_/.test(id)) continue;
        const st = this.state.items[id];
        if (st && !missing.has(id)) {
          this.report.errors.push({ path: file, code: "DUPLICATE_ID", message: `Another file (${st.path}) is already note ${id}. Remove the octonote: line to make this one a new note.` });
          claimed.add(file);
        } else if (st) {
          this.adoptMove(st, file, claimed, missing, id);
        } else if (remoteIds.has(id)) {
          // State lost (or a fresh clone): it's that note, synced from the revision in its front matter.
          const base = Number(parseFrontMatter(text).data.revision);
          this.state.items[id] = { kind, path: file, title: classify(baseOf(file))!.base, revision: Number.isInteger(base) ? base : 0, hash: "", localMoved: true } as FileState;
          claimed.add(file);
        } else {
          this.report.errors.push({ path: file, code: "FOREIGN_ID", message: `Note ${id} isn't in this project. Remove the octonote: line to make the file a new note here.` });
          claimed.add(file);
        }
      } else {
        const hash = contentHash(kind, text);
        const match = [...missing.values()].find((m) => m.kind === kind && m.hash === hash);
        if (match) this.adoptMove(this.state.items[match.id]!, file, claimed, missing, match.id);
      }
    }
    // State lost: a file at exactly the name an untracked online item would get is that item
    // (compared with it before anything is written; see syncFile).
    const remote = [
      ...this.c.notes.map((e) => ({ kind: "note" as const, e })),
      ...this.c.canvases.map((e) => ({ kind: "canvas" as const, e })),
      ...(this.c.decks ?? []).map((e) => ({ kind: "deck" as const, e })),
    ];
    for (const file of snap.files) {
      if (claimed.has(file)) continue;
      const c = classify(baseOf(file))!;
      const match = remote.find(
        ({ kind, e }) =>
          kind === c.kind &&
          !this.state.items[e.id] &&
          dirOf(file) === (e.folderId ? (this.folderDir.get(e.folderId) ?? "") : "") &&
          c.base.toLowerCase() === sanitizeName(e.title ?? "").toLowerCase(),
      );
      if (!match) continue;
      this.state.items[match.e.id] = { kind: c.kind, path: file, title: match.e.title ?? "", revision: 0, hash: "" };
      claimed.add(file);
    }

    const stackIds = new Set((this.c.stacks ?? []).map((e) => e.id));
    for (const [dir, id] of snap.stackDirs) {
      if (!id) continue;
      const st = this.state.stacks[id];
      if (!st && stackIds.has(id)) {
        // State lost: the folder is that stack (its files are compared with it in syncFile).
        this.state.stacks[id] = { path: dir, name: baseOf(dir), noteId: null, canvasId: null, localMoved: true } as StackState;
        continue;
      }
      if (!st || st.path === dir || (await this.exists(st.path))) continue;
      const from = st.path;
      for (const m of Object.values(this.state.items)) if (m.stackId === id) m.path = joinRel(dir, baseOf(m.path));
      st.path = dir;
      (st as StackState & { localMoved?: boolean }).localMoved = true;
      this.report.renamed.push({ kind: "stack", id, title: st.name, path: dir, from, online: false });
    }
  }

  private adoptMove(st: FileState, file: string, claimed: Set<string>, missing: Map<string, unknown>, id: string) {
    const from = st.path;
    claimed.delete(from);
    claimed.add(file);
    missing.delete(id);
    st.path = file;
    (st as FileState & { localMoved?: boolean }).localMoved = true;
    this.report.renamed.push({ kind: st.kind, id, title: st.title, path: file, from, online: false });
  }

  /**
   * Whatever's on disk keeps its name: an online item that wants a taken name
   * gets "Name (2)" instead, so a sync never writes over a file it didn't make.
   */
  private seedNames(snap: Snapshot) {
    for (const p of [...snap.files, ...snap.dirs, ...snap.stackDirs.keys()]) this.space(dirOf(p)).add(baseOf(p));
  }

  // ------------------------------------------------------------ one file

  private async fetchRemote(kind: FileKind, id: string, withText: boolean): Promise<Remote> {
    if (kind === "note") {
      if (!withText) {
        const p = await this.ctx.api.get<{ revision: number; title: string; updatedAt: string }>(`/pages/${id}`);
        return { revision: p.revision, title: p.title, updatedAt: p.updatedAt };
      }
      const md = await this.ctx.api.get<{ title: string; markdown: string; updatedAt: string; revision: number }>(`/pages/${id}/markdown`);
      return { revision: md.revision, title: md.title, updatedAt: md.updatedAt, text: md.markdown };
    }
    const row = await this.ctx.api.get<{ revision: number; title: string; updatedAt: string; document?: unknown }>(`/${ROUTE[kind]}/${id}`);
    return { revision: row.revision, title: row.title, updatedAt: row.updatedAt, text: `${JSON.stringify(row.document ?? {}, null, 2)}\n` };
  }

  /**
   * Writes the online version to `rel` if the file still holds `expected`
   * (null: still missing); returns the hash the state keeps, or null when the
   * file was edited meanwhile (then it's left alone).
   */
  private async writeRemote(kind: FileKind, id: string, rel: string, r: Remote, expected: string | null, frontMatter: Record<string, string> = {}): Promise<string | null> {
    const text =
      kind === "note"
        ? withFrontMatter({ ...frontMatter, octonote: id, title: r.title, revision: String(r.revision), ...(r.updatedAt ? { updatedAt: r.updatedAt } : {}) }, r.text ?? "")
        : r.text!;
    if (!(await this.replace(rel, expected, text))) return null;
    return contentHash(kind, text);
  }

  /** Saves the local file online on `base`; null when it changed online meanwhile (409). */
  private async push(kind: FileKind, id: string, rel: string, text: string, base: number): Promise<{ revision: number; updatedAt?: string } | null> {
    const baseRevision = base > 0 ? { baseRevision: base } : {};
    try {
      if (kind === "note") {
        const { data, body } = parseFrontMatter(text);
        const page = await this.ctx.api.put<{ revision: number; updatedAt: string }>(`/pages/${id}/markdown`, { markdown: body, ...baseRevision });
        // The file is at the new revision now (its body stays exactly as written). Edited
        // meanwhile: left alone, and the next sync pushes that edit on this revision.
        await this.replace(rel, text, withFrontMatter({ ...data, octonote: id, revision: String(page.revision), updatedAt: page.updatedAt }, body));
        return page;
      }
      const document = parseDocument(kind, text);
      return await this.ctx.api.patch<{ revision: number; updatedAt: string }>(`/${ROUTE[kind]}/${id}`, { document, ...baseRevision });
    } catch (err) {
      if (err instanceof CliError && err.code === "STALE_REVISION") return null;
      throw err;
    }
  }

  /** Changed in both places: the online copy next to the file, and the item waits. Unless both now say the same. */
  private async conflict(kind: FileKind, id: string, st: FileState, title: string) {
    const r = await this.fetchRemote(kind, id, true);
    const local = await this.read(st.path);
    if (local !== null && contentHash(kind, local) === remoteHash(kind, r)) {
      st.revision = r.revision;
      st.hash = contentHash(kind, local);
      st.updatedAt = r.updatedAt;
      return;
    }
    const onlinePath = joinRel(dirOf(st.path), onlineName(baseOf(st.path)));
    // No octonote: line in the copy, so it's never taken for the note itself.
    const text =
      kind === "note" ? withFrontMatter({ "online-copy-of": id, title: r.title, revision: String(r.revision) }, r.text ?? "") : r.text!;
    await this.write(onlinePath, text);
    st.conflict = { path: onlinePath, revision: r.revision };
    await this.checkpoint();
    this.report.conflicts.push({ kind, id, title, path: st.path, onlinePath });
  }

  private async syncFile(kind: FileKind, e: Entry, rel: string, stackId?: string) {
    const title = e.title ?? "";
    let st = this.state.items[e.id];
    if (!st) {
      // New online, or a stack member seen for the first time.
      const existing = await this.read(rel);
      const r = await this.fetchRemote(kind, e.id, true);
      const fresh = { kind, path: rel, title, revision: r.revision, updatedAt: e.updatedAt, folderId: e.folderId ?? null, ...(stackId ? { stackId } : {}) };
      if (existing === null || contentHash(kind, existing) === remoteHash(kind, r)) {
        const hash = await this.writeRemote(kind, e.id, rel, r, existing);
        if (hash !== null) {
          this.state.items[e.id] = { ...fresh, title: r.title, hash, updatedAt: r.updatedAt ?? e.updatedAt };
          this.report.pulled.push({ kind, id: e.id, title: r.title, path: rel });
          return;
        }
      }
      // A file is already there (state lost, or one just made): keep it, and the online copy next to it.
      st = this.state.items[e.id] = { ...fresh, hash: contentHash(kind, (await this.read(rel)) ?? "") };
      await this.conflict(kind, e.id, st, title);
      return;
    }
    delete st.removedOnline;
    const localMoved = Boolean((st as FileState & { localMoved?: boolean }).localMoved);

    // Renamed or moved online: the file follows.
    if (st.path !== rel) {
      const from = st.path;
      if (await this.exists(from)) await this.move(from, rel);
      st.path = rel;
      this.report.renamed.push({ kind, id: e.id, title, path: rel, from, online: true });
      await this.checkpoint();
    }

    // Renamed or moved here: the item follows (not for a stack's own note and canvas).
    if (localMoved && !stackId) await this.followLocalMove(kind, e, st);

    const text = await this.read(st.path);
    let base = st.revision;
    if (st.conflict) {
      if (await this.exists(st.conflict.path)) {
        this.report.conflicts.push({ kind, id: e.id, title, path: st.path, onlinePath: st.conflict.path });
        return;
      }
      // The online copy is gone: merged. The file is what to keep, made on the revision the copy showed.
      base = st.conflict.revision;
      delete st.conflict;
      st.hash = "";
    }

    const unchangedOnline = !stackId && !localMoved && st.updatedAt !== undefined && st.updatedAt === e.updatedAt && base === st.revision;
    const remote: Remote = unchangedOnline ? { revision: st.revision, title } : await this.fetchRemote(kind, e.id, false);
    st.title = title;
    st.folderId = e.folderId ?? null;

    if (text === null) {
      if (remote.revision > st.revision) {
        // Deleted here but changed online since: it comes back (unless a file is back already).
        const hash = await this.writeRemote(kind, e.id, st.path, await this.fetchRemote(kind, e.id, true), null);
        if (hash === null) return;
        st.hash = hash;
        st.revision = remote.revision;
        this.report.pulled.push({ kind, id: e.id, title, path: st.path });
      } else this.report.deletedLocally.push({ kind, id: e.id, title, path: st.path });
      st.updatedAt = remote.updatedAt ?? e.updatedAt;
      return;
    }

    if (!st.hash) {
      // Unknown what the file was synced from (state lost, just merged, or just created): the same as online means in step.
      const r = remote.text !== undefined ? remote : await this.fetchRemote(kind, e.id, true);
      if (contentHash(kind, text) === remoteHash(kind, r)) {
        st.hash = contentHash(kind, text);
        st.revision = r.revision;
        st.updatedAt = r.updatedAt ?? e.updatedAt;
        return;
      }
    }

    const localChanged = contentHash(kind, text) !== st.hash;
    const remoteChanged = remote.revision > base;
    if (!localChanged && !remoteChanged) {
      st.updatedAt = remote.updatedAt ?? e.updatedAt;
      return;
    }
    if (remoteChanged && !localChanged) {
      const r = remote.text !== undefined ? remote : await this.fetchRemote(kind, e.id, true);
      const fm = kind === "note" ? parseFrontMatter(text).data : {};
      const hash = await this.writeRemote(kind, e.id, st.path, r, text, fm);
      // Edited here while the online version was on its way: changed in both places.
      if (hash === null) return this.conflict(kind, e.id, st, title);
      st.hash = hash;
      st.revision = r.revision;
      st.updatedAt = r.updatedAt ?? e.updatedAt;
      this.report.pulled.push({ kind, id: e.id, title, path: st.path });
      return;
    }
    if (remoteChanged) return this.conflict(kind, e.id, st, title);
    const saved = await this.push(kind, e.id, st.path, text, base);
    if (!saved) return this.conflict(kind, e.id, st, title);
    st.revision = saved.revision;
    st.updatedAt = saved.updatedAt;
    // What was sent; an edit made since then differs from it, so the next sync pushes that too.
    st.hash = contentHash(kind, text);
    this.report.pushed.push({ kind, id: e.id, title, path: st.path });
    await this.checkpoint();
  }

  /** A file renamed or moved here: rename the item, and move it to the folder it's now in. */
  private async followLocalMove(kind: FileKind, e: Entry, st: FileState) {
    const base = classify(baseOf(st.path))!.base;
    if (!keeps(base, e.title ?? "")) {
      await this.ctx.api.patch(`/${ROUTE[kind]}/${e.id}`, { title: base.slice(0, 120) });
      e.title = base;
    }
    const folderId = this.folderIdOf(dirOf(st.path));
    if ((e.folderId ?? null) !== folderId) {
      await this.ctx.api.post(`/${ROUTE[kind]}/${e.id}/move`, { projectId: this.c.project.id, folderId });
      e.folderId = folderId;
    }
  }

  // ---------------------------------------------------------------- stacks

  private async syncStack(e: Entry, dir: string) {
    const name = e.name ?? e.title ?? "";
    // Its note and canvas always come from Octonote, never from the state: a state
    // from someone else could otherwise point a stack at any note you can edit.
    const s = await this.ctx.api.get<{ noteId: string | null; canvasId: string | null }>(`/stacks/${e.id}`);
    const noteId = s.noteId && /^pag_/.test(s.noteId) ? s.noteId : null;
    const canvasId = s.canvasId && /^cnv_/.test(s.canvasId) ? s.canvasId : null;
    let st = this.state.stacks[e.id];
    if (!st) {
      st = this.state.stacks[e.id] = { path: dir, name, noteId, canvasId };
      if (!this.report.renamed.some((r) => r.id === e.id) && !(await this.exists(st.path))) this.report.pulled.push({ kind: "stack", id: e.id, title: name, path: dir });
    }
    st.noteId = noteId;
    st.canvasId = canvasId;
    for (const [id, m] of Object.entries(this.state.items)) if (m.stackId === e.id && id !== noteId && id !== canvasId) delete this.state.items[id];
    delete st.removedOnline;
    if ((st as StackState & { localMoved?: boolean }).localMoved) {
      const base = baseOf(st.path);
      if (!keeps(base, name)) await this.ctx.api.patch(`/stacks/${e.id}`, { name: base.slice(0, 120) });
      const folderId = this.folderIdOf(dirOf(st.path));
      if ((e.folderId ?? null) !== folderId) await this.ctx.api.post(`/stacks/${e.id}/move`, { projectId: this.c.project.id, folderId });
    } else if (st.path !== dir) {
      const from = st.path;
      if ((await this.exists(from)) && !(await this.exists(dir))) await this.move(from, dir);
      for (const m of Object.values(this.state.items))
        if (m.stackId === e.id) {
          m.path = joinRel(dir, baseOf(m.path));
          if (m.conflict) m.conflict.path = joinRel(dir, baseOf(m.conflict.path));
        }
      st.path = dir;
      this.report.renamed.push({ kind: "stack", id: e.id, title: name, path: dir, from, online: true });
      await this.checkpoint();
    }
    st.name = name;
    st.folderId = e.folderId ?? null;
    st.updatedAt = e.updatedAt;
    await this.inspect(st.path);
    await mkdir(this.abs(st.path), { recursive: true });
    const marker = joinRel(st.path, STACK_MARKER);
    if ((await this.read(marker)) !== markerText(e.id)) await this.write(marker, markerText(e.id));
    if (noteId) await this.syncFile("note", { id: noteId, title: name }, joinRel(st.path, STACK_NOTE), e.id);
    if (canvasId) await this.syncFile("canvas", { id: canvasId, title: name }, joinRel(st.path, STACK_CANVAS), e.id);
  }

  // --------------------------------------------------- gone online

  /** Kept in the state (so the files aren't taken for new ones) until the files are gone too. */
  private async markRemoved(seen: Set<string>) {
    for (const [id, st] of Object.entries(this.state.stacks)) {
      if (seen.has(id)) continue;
      if (!(await this.exists(st.path))) {
        delete this.state.stacks[id];
        continue;
      }
      st.removedOnline = true;
      this.report.removedOnline.push({ kind: "stack", id, title: st.name, path: st.path });
    }
    for (const [id, st] of Object.entries(this.state.items)) {
      if (st.stackId ? seen.has(st.stackId) : seen.has(id)) continue;
      if (!(await this.exists(st.path))) {
        delete this.state.items[id];
        continue;
      }
      st.removedOnline = true;
      if (!st.stackId) this.report.removedOnline.push({ kind: st.kind, id, title: st.title, path: st.path });
    }
  }

  // --------------------------------------------------- new here

  /**
   * The item made online goes into the state at once, with no hash (content
   * not synced yet), before its content is sent: if that fails, the next sync
   * sends it again instead of making the item a second time.
   */
  private async adopt(kind: FileKind, row: { id: string; title?: string; revision?: number; updatedAt?: string }, rel: string, extra: Partial<FileState>) {
    const revision = typeof row.revision === "number" ? row.revision : (await this.fetchRemote(kind, row.id, false)).revision;
    const st: FileState = { kind, path: rel, title: row.title ?? "", revision, hash: "", updatedAt: row.updatedAt, ...extra };
    this.state.items[row.id] = st;
    await this.checkpoint();
    return st;
  }

  /** Sends a new item's file as its content, on the revision it was made at. */
  private async pushNew(kind: FileKind, id: string, st: FileState) {
    const text = await this.read(st.path);
    if (text === null) return;
    if (kind === "note" && !parseFrontMatter(text).body.trim()) return;
    const saved = await this.push(kind, id, st.path, text, st.revision);
    if (!saved) return this.conflict(kind, id, st, st.title);
    st.revision = saved.revision;
    st.updatedAt = saved.updatedAt;
    st.hash = contentHash(kind, text);
    await this.checkpoint();
  }

  private async createNewLocal(snap: Snapshot, claimed: Set<string>) {
    const project = this.c.project.id;
    const place = (dir: string) => {
      const folderId = this.folderIdOf(dir);
      return { projectId: project, ...(folderId ? { folderId } : {}) };
    };
    type Made = { id: string; title: string; revision?: number; updatedAt: string };
    for (const file of [...snap.files].sort()) {
      if (claimed.has(file)) continue;
      const c = classify(baseOf(file))!;
      if (dirOf(file) && !this.folderIdOf(dirOf(file))) continue; // its folder couldn't be made (reported)
      await this.guard(file, async () => {
        const text = (await this.read(file)) ?? "";
        const ws = await this.workspace();
        const folderId = this.folderIdOf(dirOf(file));
        if (c.kind === "note") {
          const { data, body } = parseFrontMatter(text);
          const title = (data.title?.trim() || c.base).slice(0, 120);
          // Made empty, then filled like any push: markdown the server refuses (a bad ```quiz, say)
          // is reported on this item instead of leaving an empty note online on every sync.
          const page = await this.ctx.api.post<Made>(`/workspaces/${ws}/pages`, { title, ...place(dirOf(file)) });
          const st = await this.adopt("note", page, file, { folderId });
          this.report.created.push({ kind: "note", id: page.id, title: page.title, path: file });
          // The id in the front matter, so the file is still this note if it's moved (or the state lost).
          await this.replace(file, text, withFrontMatter({ ...data, octonote: page.id, title: page.title, revision: String(st.revision) }, body));
          await this.pushNew("note", page.id, st);
        } else if (c.kind === "canvas") {
          parseDocument("canvas", text);
          const made = await this.ctx.api.post<Made>(`/workspaces/${ws}/canvases`, { title: c.base.slice(0, 120), ...place(dirOf(file)) });
          const st = await this.adopt("canvas", made, file, { folderId });
          this.report.created.push({ kind: "canvas", id: made.id, title: made.title, path: file });
          await this.pushNew("canvas", made.id, st);
        } else {
          const document = parseDocument("deck", text);
          // One call: the deck is made with its document, or not at all.
          const row = await this.ctx.api.post<Made>(`/workspaces/${ws}/decks`, { title: c.base.slice(0, 120), ...place(dirOf(file)), document });
          const st = await this.adopt("deck", row, file, { folderId });
          st.hash = contentHash("deck", text);
          this.report.created.push({ kind: "deck", id: row.id, title: row.title, path: file });
          await this.checkpoint();
        }
      });
    }
    for (const [dir, id] of snap.stackDirs) {
      if (id && this.state.stacks[id]) continue;
      if (id) {
        this.report.errors.push({ path: dir, code: "FOREIGN_ID", message: `Stack ${id} isn't in this project. Empty its .stack file to make the folder a new stack here.` });
        continue;
      }
      await this.guard(dir, () => this.createStack(dir, place(dirOf(dir))));
    }
  }

  private async createStack(dir: string, place: { projectId: string; folderId?: string }) {
    const noteRel = joinRel(dir, STACK_NOTE);
    const canvasRel = joinRel(dir, STACK_CANVAS);
    const hasNote = (await this.read(noteRel)) !== null;
    const canvasText = await this.read(canvasRel);
    // Check the canvas before making anything, so a bad file doesn't leave half a stack.
    if (canvasText !== null) parseDocument("canvas", canvasText);
    const ws = await this.workspace();
    const name = baseOf(dir).slice(0, 120);
    const s = await this.ctx.api.post<{ id: string; name: string; updatedAt: string; noteId: string | null; canvasId: string | null }>(`/workspaces/${ws}/stacks`, { name, ...place });
    this.state.stacks[s.id] = { path: dir, name: s.name, noteId: s.noteId, canvasId: s.canvasId, updatedAt: s.updatedAt, folderId: place.folderId ?? null };
    await this.checkpoint();
    await this.write(joinRel(dir, STACK_MARKER), markerText(s.id));
    this.report.created.push({ kind: "stack", id: s.id, title: s.name, path: dir });
    if (s.noteId) {
      if (hasNote) await this.pushNew("note", s.noteId, await this.adopt("note", { id: s.noteId, title: s.name }, noteRel, { stackId: s.id }));
      else await this.syncFile("note", { id: s.noteId, title: s.name }, noteRel, s.id);
    }
    if (s.canvasId) {
      if (canvasText !== null) await this.pushNew("canvas", s.canvasId, await this.adopt("canvas", { id: s.canvasId, title: s.name }, canvasRel, { stackId: s.id }));
      else await this.syncFile("canvas", { id: s.canvasId, title: s.name }, canvasRel, s.id);
    }
  }

  private async writeReadme() {
    const current = await this.read(README);
    // Ours (or missing): keep it current. Someone else's: leave it.
    if (current === null || (current.startsWith(SYNC_README_MARK) && current !== SYNC_README)) await this.write(README, SYNC_README);
  }
}

/**
 * The minimum the server asks of every canvas item (canvases.service's
 * isCanvasItemShape): an object with a non-empty string `id` and `type`.
 */
function isCanvasItemShape(item: unknown): boolean {
  if (!item || typeof item !== "object" || Array.isArray(item)) return false;
  const { id, type } = item as { id?: unknown; type?: unknown };
  return typeof id === "string" && id.length > 0 && typeof type === "string" && type.length > 0;
}

/** Canvas / deck JSON checked like `canvas push` / `deck push` (and the server) do, before it's sent. */
export function parseDocument(kind: "canvas" | "deck", text: string): unknown {
  const code = kind === "canvas" ? "INVALID_CANVAS" : "INVALID_DECK";
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new CliError(`That ${kind} file isn't JSON.`, code);
  }
  const d = doc as { version?: unknown; items?: unknown; slides?: unknown } | null;
  const ok =
    kind === "canvas"
      ? d && typeof d === "object" && d.version === 1 && Array.isArray(d.items)
      : d && typeof d === "object" && (d.version === 1 || d.version === 2) && Array.isArray(d.slides);
  if (!ok)
    throw new CliError(
      kind === "canvas"
        ? "That JSON isn't an Octonote canvas (it needs `version: 1` and an `items` list)."
        : "That JSON isn't an Octonote deck (it needs a `version` and a `slides` list).",
      code,
    );
  if (kind === "canvas") {
    const bad = (d!.items as unknown[]).findIndex((it) => !isCanvasItemShape(it));
    if (bad !== -1) throw new CliError(`Canvas item ${bad} must be an object with a string id and type.`, code);
  }
  return doc;
}
