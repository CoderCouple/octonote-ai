"use client";

import type { FolderLike, FolderTreeNode } from "@octonote/shared";
import { Check, Folder } from "lucide-react";
import { flattenFolderTree } from "@octonote/shared";
import { cn } from "@/lib/utils";

/**
 * A project's folders as indented, selectable rows (all levels open), for
 * the move pickers. `indent` shifts the whole tree right, e.g. under its
 * project's row.
 */
export function FolderTreeOptions<F extends FolderLike>({
  tree,
  selected,
  onSelect,
  disabled,
  indent = 0,
}: {
  tree: readonly FolderTreeNode<F>[];
  /** The chosen folder's id, if the choice is one of these. */
  selected: string | null;
  onSelect: (folderId: string) => void;
  /** Folders that can't be chosen (the folder being moved, its sub-folders, too deep). */
  disabled?: (folderId: string) => boolean;
  indent?: number;
}) {
  return (
    <>
      {flattenFolderTree(tree).map((n) => {
        const off = disabled?.(n.folder.id) ?? false;
        const on = selected === n.folder.id;
        return (
          <li key={n.folder.id}>
            <button
              type="button"
              disabled={off}
              onClick={() => onSelect(n.folder.id)}
              style={{ paddingLeft: `${0.75 + (indent + n.depth) * 1}rem` }}
              className={cn(
                "hover:bg-accent flex w-full items-center gap-2 rounded-md py-1.5 pr-3 text-left text-sm disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent",
                on && "bg-accent",
              )}
            >
              <Folder className="text-muted-foreground size-4 shrink-0" />
              <span className="flex-1 truncate">{n.folder.name}</span>
              {on ? <Check className="size-4" /> : null}
            </button>
          </li>
        );
      })}
    </>
  );
}
