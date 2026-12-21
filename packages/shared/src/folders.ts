/**
 * Folders inside a project (2026-12-21). They organise one project's notes,
 * canvases, stacks, decks and studio items, and nest up to
 * MAX_FOLDER_DEPTH levels. They are never shared or published on their own:
 * every item keeps following its project's access.
 */
import { z } from "zod";
import { ID_PREFIXES } from "./ids";

/** project › at most this many folder levels. */
export const MAX_FOLDER_DEPTH = 10;
/** Folders in one project, all levels together. */
export const MAX_FOLDERS_PER_PROJECT = 200;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

export const FolderIdSchema = z.string().regex(new RegExp(`^${ID_PREFIXES.folder}_${UUID}$`), {
  message: `Expected ${ID_PREFIXES.folder}_<uuid> id`,
});

const projectId = z.string().regex(new RegExp(`^${ID_PREFIXES.project}_${UUID}$`), {
  message: `Expected ${ID_PREFIXES.project}_<uuid> id`,
});

const FolderName = z.string().trim().min(1).max(120);

/** POST /projects/:id/folders — at the project's top level, or inside `parentId`. */
export const FolderCreateSchema = z.object({
  name: FolderName,
  parentId: FolderIdSchema.nullable().optional(),
});
export type FolderCreate = z.infer<typeof FolderCreateSchema>;

/** PATCH /folders/:id */
export const FolderUpdateSchema = z.object({
  name: FolderName,
});
export type FolderUpdate = z.infer<typeof FolderUpdateSchema>;

/**
 * POST /folders/:id/move — under another folder of the same project, or to
 * its top level with null. `projectId`, if sent, must be the folder's own
 * project: folders don't move between projects (yet).
 */
export const FolderMoveSchema = z.object({
  parentId: FolderIdSchema.nullable(),
  projectId: projectId.optional(),
});
export type FolderMove = z.infer<typeof FolderMoveSchema>;

/** POST /projects/:id/folders/reorder — these folders get positions 0, 1, 2… in this order. */
export const FolderReorderSchema = z.object({
  ids: z.array(FolderIdSchema).max(MAX_FOLDERS_PER_PROJECT),
});
export type FolderReorder = z.infer<typeof FolderReorderSchema>;

export const FolderSchema = z.object({
  id: FolderIdSchema,
  workspaceId: z.string(),
  projectId: projectId,
  parentId: FolderIdSchema.nullable(),
  name: z.string(),
  position: z.number(),
  createdByUserId: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Folder = z.infer<typeof FolderSchema>;

/** What buildFolderTree needs of a folder. */
export interface FolderLike {
  id: string;
  parentId: string | null;
  position: number;
  name: string;
}

export interface FolderTreeNode<F extends FolderLike = FolderLike> {
  folder: F;
  /** 1 for a folder at the project's top level. */
  depth: number;
  children: FolderTreeNode<F>[];
}

const bySiblingOrder = (a: FolderLike, b: FolderLike) =>
  a.position - b.position ||
  a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }) ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * The folders of one project as a tree, from the flat list the API returns.
 * Never loops: a folder whose parent is missing (an orphan) or that sits in
 * a cycle goes to the top level, and each folder appears exactly once.
 * Folders deeper than MAX_FOLDER_DEPTH (which the API never makes) are kept
 * where they are, with their real depth.
 */
export function buildFolderTree<F extends FolderLike>(folders: readonly F[]): FolderTreeNode<F>[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const childrenOf = new Map<string, F[]>();
  const roots: F[] = [];
  for (const f of byId.values()) {
    if (f.parentId && f.parentId !== f.id && byId.has(f.parentId)) {
      const list = childrenOf.get(f.parentId) ?? [];
      list.push(f);
      childrenOf.set(f.parentId, list);
    } else {
      roots.push(f);
    }
  }
  const visited = new Set<string>();
  const grow = (f: F, depth: number): FolderTreeNode<F> => {
    visited.add(f.id);
    const kids = (childrenOf.get(f.id) ?? []).filter((c) => !visited.has(c.id)).sort(bySiblingOrder);
    const node: FolderTreeNode<F> = { folder: f, depth, children: [] };
    for (const c of kids) if (!visited.has(c.id)) node.children.push(grow(c, depth + 1));
    return node;
  };
  const tree = roots.sort(bySiblingOrder).map((f) => grow(f, 1));
  // Whatever is left sits in a cycle (it never reaches a root): start each at the top.
  const stranded = [...byId.values()].filter((f) => !visited.has(f.id)).sort(bySiblingOrder);
  for (const f of stranded) if (!visited.has(f.id)) tree.push(grow(f, 1));
  return tree.sort((a, b) => bySiblingOrder(a.folder, b.folder));
}

/** The tree depth-first (a folder, then its sub-folders), e.g. for ordering a project's items. */
export function flattenFolderTree<F extends FolderLike>(tree: readonly FolderTreeNode<F>[]): FolderTreeNode<F>[] {
  const out: FolderTreeNode<F>[] = [];
  const walk = (nodes: readonly FolderTreeNode<F>[]) => {
    for (const n of nodes) {
      out.push(n);
      walk(n.children);
    }
  };
  walk(tree);
  return out;
}

/** Breadcrumbs: the folder and its ancestors, top level first. Stops at a missing parent or a cycle. */
export function folderPath<F extends FolderLike>(folders: readonly F[], id: string): F[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const path: F[] = [];
  const seen = new Set<string>();
  let cursor = byId.get(id);
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    path.unshift(cursor);
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
  }
  return path;
}
