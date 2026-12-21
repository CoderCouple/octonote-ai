/**
 * A published project's folders, as the reader sees them: the project page
 * shows one level at a time (?folder=…), and the rail on a published item
 * shows the whole tree. Everything comes from the project data the public
 * API already returned; nothing here fetches by folder id.
 */
import { buildFolderTree, folderPath, type FolderTreeNode } from "@octonote/shared";
import type { PublicFolder, PublicKind } from "../types";

interface Placed {
  kind: PublicKind;
  id: string;
  folderId?: string | null;
}

/** Notes, then canvases, stacks and decks: the order the rail lists a level's items in. */
export const KIND_ORDER: PublicKind[] = ["page", "canvas", "stack", "deck"];

/** The folder an item shows in: its own if we know it, else the top level (never nowhere). */
export function placedIn(item: Placed, known: ReadonlySet<string>): string | null {
  return item.folderId && known.has(item.folderId) ? item.folderId : null;
}

/** The open folder from `?folder=`: only a folder of this project counts; anything else is the top level. */
export function openFolderId(folders: readonly PublicFolder[], asked: string | null | undefined): string | null {
  return asked && folders.some((f) => f.id === asked) ? asked : null;
}

export interface FolderSummary {
  id: string;
  name: string;
  /** Items directly inside it. */
  itemCount: number;
  /** Sub-folders directly inside it. */
  folderCount: number;
}

/** One level of the project page: its folders (in the author's order), its items, and the trail to it. */
export function projectLevel<T extends Placed>(
  items: readonly T[],
  folders: readonly PublicFolder[],
  current: string | null,
): { folders: FolderSummary[]; items: T[]; path: PublicFolder[] } {
  const tree = buildFolderTree(folders);
  const known = new Set(folders.map((f) => f.id));
  const direct = new Map<string, number>();
  for (const i of items) {
    const at = placedIn(i, known);
    if (at) direct.set(at, (direct.get(at) ?? 0) + 1);
  }
  const find = (nodes: FolderTreeNode<PublicFolder>[]): FolderTreeNode<PublicFolder> | undefined => {
    for (const n of nodes) {
      if (n.folder.id === current) return n;
      const hit = find(n.children);
      if (hit) return hit;
    }
    return undefined;
  };
  const level = current ? (find(tree)?.children ?? []) : tree;
  return {
    folders: level.map((n) => ({
      id: n.folder.id,
      name: n.folder.name,
      itemCount: direct.get(n.folder.id) ?? 0,
      folderCount: n.children.length,
    })),
    items: items.filter((i) => placedIn(i, known) === current),
    path: current ? folderPath(folders, current) : [],
  };
}

export interface OutlineLevel<T extends Placed> {
  folder: PublicFolder | null;
  /** 0 for the project's top level. */
  depth: number;
  /** Grouped by kind (KIND_ORDER), each group in the order given. */
  items: T[];
  children: OutlineLevel<T>[];
}

/** The whole project as a tree: each level's items, then its sub-folders. */
export function projectOutline<T extends Placed>(
  items: readonly T[],
  folders: readonly PublicFolder[],
): OutlineLevel<T> {
  const known = new Set(folders.map((f) => f.id));
  const byFolder = new Map<string | null, T[]>();
  for (const i of items) {
    const at = placedIn(i, known);
    byFolder.set(at, [...(byFolder.get(at) ?? []), i]);
  }
  const grouped = (at: string | null) => {
    const list = byFolder.get(at) ?? [];
    return KIND_ORDER.flatMap((k) => list.filter((i) => i.kind === k));
  };
  const grow = (n: FolderTreeNode<PublicFolder>): OutlineLevel<T> => ({
    folder: n.folder,
    depth: n.depth,
    items: grouped(n.folder.id),
    children: n.children.map(grow),
  });
  return { folder: null, depth: 0, items: grouped(null), children: buildFolderTree(folders).map(grow) };
}

/** Reading order (Previous / Next): a level's items, then each sub-folder's, depth first — like a deck made from the project. */
export function readingOrder<T extends Placed>(outline: OutlineLevel<T>): T[] {
  return [...outline.items, ...outline.children.flatMap(readingOrder)];
}

/** The folders to open so an item is visible: its folder and every folder above it. */
export function foldersAbove(folders: readonly PublicFolder[], item: Placed | undefined): string[] {
  if (!item) return [];
  const at = placedIn(item, new Set(folders.map((f) => f.id)));
  return at ? folderPath(folders, at).map((f) => f.id) : [];
}

/** Items anywhere under a level (its sub-folders included). */
export function countUnder(level: OutlineLevel<Placed>): number {
  return level.items.length + level.children.reduce((sum, c) => sum + countUnder(c), 0);
}
