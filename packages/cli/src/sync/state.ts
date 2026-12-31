/**
 * The sync folder's memory, `.octonote/state.json`: which path is which item,
 * and the revision + content hash each file had when it was last synced, so
 * the next sync knows what changed locally (hash), online (revision) or both.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { CliError } from "../core/errors.js";
import { STATE_DIR, type FileKind } from "./names.js";

export interface FileState {
  kind: FileKind;
  /** Relative to the sync folder, "/"-separated. */
  path: string;
  title: string;
  /** The item's revision the file was last synced at. */
  revision: number;
  /** Hash of the file's content then (a note's markdown without front matter; canvas/deck JSON canonical). */
  hash: string;
  /** The project list's updatedAt then: unchanged means nothing to fetch. */
  updatedAt?: string;
  folderId?: string | null;
  /** Set for a stack's note and canvas. */
  stackId?: string;
  /** Changed in both places: the online copy is at `path`; resolved once that file is gone. */
  conflict?: { path: string; revision: number };
  /** Deleted (or taken out of the project) online; the local file is left alone. */
  removedOnline?: boolean;
}

export interface StackState {
  /** The stack's folder. */
  path: string;
  name: string;
  noteId: string | null;
  canvasId: string | null;
  updatedAt?: string;
  folderId?: string | null;
  removedOnline?: boolean;
}

export interface SyncState {
  version: 1;
  projectId: string;
  projectName: string;
  apiUrl: string;
  lastSyncAt: string | null;
  /** Notes, canvases and decks (stack members included), by id. */
  items: Record<string, FileState>;
  stacks: Record<string, StackState>;
  /** Folder id → its directory. */
  folders: Record<string, string>;
}

export const statePath = (root: string) => path.join(root, STATE_DIR, "state.json");

export function emptyState(projectId: string, projectName: string, apiUrl: string): SyncState {
  return { version: 1, projectId, projectName, apiUrl, lastSyncAt: null, items: {}, stacks: {}, folders: {} };
}

export async function loadState(root: string): Promise<SyncState | null> {
  let text: string;
  try {
    text = await readFile(statePath(root), "utf8");
  } catch {
    return null;
  }
  try {
    const s = JSON.parse(text) as SyncState;
    if (s.version !== 1 || typeof s.projectId !== "string") throw new Error("version");
    return { ...s, items: s.items ?? {}, stacks: s.stacks ?? {}, folders: s.folders ?? {} };
  } catch {
    throw new CliError(`${statePath(root)} isn't a sync state this CLI can read.`, "SYNC_STATE_INVALID", {
      hint: "Move the folder's .octonote away to start over (files with front matter are matched again by their id).",
    });
  }
}

/** Written to a temp file first, so a crash never leaves half a state. */
export async function saveState(root: string, state: SyncState) {
  const file = statePath(root);
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await writeFile(tmp, `${JSON.stringify(state, null, 2)}\n`);
  await rename(tmp, file);
}

export const sha = (text: string) => createHash("sha256").update(text).digest("hex");

/** JSON compared by content, not formatting; text that isn't JSON hashes as it is. */
export function jsonHash(text: string): string {
  try {
    return sha(JSON.stringify(JSON.parse(text)));
  } catch {
    return sha(text);
  }
}
