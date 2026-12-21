/**
 * Small questions about a project's folder tree that the pickers and the
 * project page ask. The tree itself comes from buildFolderTree in
 * @octonote/shared, which never loops.
 */
import { flattenFolderTree, MAX_FOLDER_DEPTH, type FolderLike, type FolderTreeNode } from "@octonote/shared";

/** A folder and everything under it. */
export function subtreeIds<F extends FolderLike>(tree: readonly FolderTreeNode<F>[], id: string): Set<string> {
  const ids = new Set<string>();
  const find = (nodes: readonly FolderTreeNode<F>[]): FolderTreeNode<F> | null => {
    for (const n of nodes) {
      if (n.folder.id === id) return n;
      const hit = find(n.children);
      if (hit) return hit;
    }
    return null;
  };
  const root = find(tree);
  if (root) for (const n of flattenFolderTree([root])) ids.add(n.folder.id);
  return ids;
}

/** Levels in the folder's subtree, itself included (1 for a folder with no sub-folders). */
export function subtreeHeight<F extends FolderLike>(tree: readonly FolderTreeNode<F>[], id: string): number {
  const nodes = flattenFolderTree(tree).filter((n) => subtreeIds(tree, id).has(n.folder.id));
  const top = nodes.find((n) => n.folder.id === id);
  if (!top) return 1;
  return Math.max(...nodes.map((n) => n.depth)) - top.depth + 1;
}

/** Depth of a folder (1 at the project's top level); 0 for the top level itself (null). */
export function depthOf<F extends FolderLike>(tree: readonly FolderTreeNode<F>[], id: string | null): number {
  if (!id) return 0;
  return flattenFolderTree(tree).find((n) => n.folder.id === id)?.depth ?? 0;
}

/** Whether a new sub-folder fits under `parentId` (null: the top level). */
export function canNestUnder<F extends FolderLike>(tree: readonly FolderTreeNode<F>[], parentId: string | null): boolean {
  return depthOf(tree, parentId) < MAX_FOLDER_DEPTH;
}

/**
 * Where folder `id` may move: not into itself or its own sub-folders, and
 * not so deep that its subtree passes MAX_FOLDER_DEPTH. Null (the top level)
 * is always allowed.
 */
export function canMoveFolderTo<F extends FolderLike>(
  tree: readonly FolderTreeNode<F>[],
  id: string,
  parentId: string | null,
): boolean {
  if (parentId === null) return true;
  if (subtreeIds(tree, id).has(parentId)) return false;
  return depthOf(tree, parentId) + subtreeHeight(tree, id) <= MAX_FOLDER_DEPTH;
}

