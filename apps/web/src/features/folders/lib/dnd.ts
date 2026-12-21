/**
 * What a drop means when items and folders are dragged around inside a
 * project (the project page and the side menu). Pure, so it's tested on its
 * own; the drag-and-drop wiring lives in components/folder-dnd.tsx.
 *
 * Drags never leave a project: moving to another project changes who can
 * see an item, so that goes through the Move dialog instead.
 */
import type { FolderLike, FolderTreeNode } from "@octonote/shared";
import { flattenFolderTree } from "@octonote/shared";
import { canMoveFolderTo } from "./tree";

/** Over a folder: in front of it, into it, or after it (the last two edges reorder). */
export type DropZone = "before" | "into" | "after";

export interface Point {
  x: number;
  y: number;
}
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Where over `rect` the point is. With `edges`, the outer quarter at each
 * end of `axis` means before/after (reordering); otherwise always "into".
 */
export function zoneAt(rect: Box, point: Point, axis: "x" | "y", edges: boolean): DropZone {
  if (!edges) return "into";
  const start = axis === "y" ? rect.top : rect.left;
  const size = axis === "y" ? rect.height : rect.width;
  if (size <= 0) return "into";
  const at = ((axis === "y" ? point.y : point.x) - start) / size;
  if (at < 0.25) return "before";
  if (at > 0.75) return "after";
  return "into";
}

/** What is being dragged. */
export type DragSubject =
  | { type: "item"; projectId: string | null; folderId: string | null }
  | { type: "folder"; projectId: string; folderId: string };

/** Where it is dropped: a folder, or a project's top level (folderId null). projectId null: "Not in a project". */
export interface DropTarget {
  projectId: string | null;
  folderId: string | null;
}

export type DropPlan =
  /** Nothing changes (dropped where it already is). */
  | { kind: "none" }
  /** Not allowed; `reason` is said to the person. */
  | { kind: "refused"; reason: string }
  | { kind: "move-item"; projectId: string; folderId: string | null }
  /**
   * A folder: `parentId` is its new parent (null: the top level); `move` is
   * whether that changes; `order` (when set) is the full new order of that
   * parent's sub-folders.
   */
  | { kind: "move-folder"; parentId: string | null; move: boolean; order: string[] | null };

export const OTHER_PROJECT =
  "Drag and drop moves things inside one project. To move to another project, use Move to project: who can see it may change.";

const parentOf = <F extends FolderLike>(tree: readonly FolderTreeNode<F>[], id: string) =>
  flattenFolderTree(tree).find((n) => n.folder.id === id)?.folder.parentId ?? null;

/** The sub-folders of `parentId` (null: the top level), in order. */
export function siblingIds<F extends FolderLike>(tree: readonly FolderTreeNode<F>[], parentId: string | null): string[] {
  if (parentId === null) return tree.map((n) => n.folder.id);
  const node = flattenFolderTree(tree).find((n) => n.folder.id === parentId);
  return node ? node.children.map((c) => c.folder.id) : [];
}

/**
 * Plans a drop. `tree` is the project's folder tree (the subject's project);
 * `zone` only matters when the target is a folder and a folder is dragged.
 */
export function planDrop<F extends FolderLike>(
  tree: readonly FolderTreeNode<F>[],
  subject: DragSubject,
  target: DropTarget,
  zone: DropZone = "into",
): DropPlan {
  if (!subject.projectId || target.projectId !== subject.projectId) {
    return { kind: "refused", reason: OTHER_PROJECT };
  }
  if (subject.type === "item") {
    if (target.folderId === subject.folderId) return { kind: "none" };
    return { kind: "move-item", projectId: subject.projectId, folderId: target.folderId };
  }

  const id = subject.folderId;
  const currentParent = parentOf(tree, id);
  const onFolder = target.folderId;
  if (onFolder === id) return { kind: "none" };

  if (onFolder === null || zone === "into") {
    // Into a folder (or the top level), at the end.
    if (onFolder === currentParent) return { kind: "none" };
    if (!canMoveFolderTo(tree, id, onFolder)) {
      return {
        kind: "refused",
        reason: onFolder && parentOfChain(tree, onFolder).includes(id)
          ? "A folder can't go inside itself."
          : "That would nest folders more than 10 levels deep.",
      };
    }
    return { kind: "move-folder", parentId: onFolder, move: true, order: null };
  }

  // Before / after a folder: next to it, under the same parent.
  const parentId = parentOf(tree, onFolder);
  const move = parentId !== currentParent;
  if (move && !canMoveFolderTo(tree, id, parentId)) {
    return { kind: "refused", reason: "That would nest folders more than 10 levels deep." };
  }
  const before = siblingIds(tree, parentId);
  const order = before.filter((x) => x !== id);
  const at = order.indexOf(onFolder);
  order.splice(zone === "before" ? at : at + 1, 0, id);
  if (!move && order.every((x, i) => x === before[i])) return { kind: "none" };
  return { kind: "move-folder", parentId, move, order };
}

/** The folder and every folder above it. */
function parentOfChain<F extends FolderLike>(tree: readonly FolderTreeNode<F>[], id: string): string[] {
  const byId = new Map(flattenFolderTree(tree).map((n) => [n.folder.id, n.folder]));
  const out: string[] = [];
  let cursor = byId.get(id);
  while (cursor && !out.includes(cursor.id)) {
    out.push(cursor.id);
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
  }
  return out;
}

/** The folders with new positions after a reorder, for showing it before the server answers. */
export function withOrder<F extends FolderLike>(folders: readonly F[], parentId: string | null, order: readonly string[]): F[] {
  const pos = new Map(order.map((id, i) => [id, i]));
  return folders.map((f) =>
    pos.has(f.id) ? { ...f, parentId, position: pos.get(f.id)! } : f,
  );
}
