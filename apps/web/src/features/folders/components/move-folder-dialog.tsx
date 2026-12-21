"use client";

import type { FolderLike, FolderTreeNode } from "@octonote/shared";
import { Check, FolderRoot } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { moveFolderClientApi } from "../api/folders-client-api";
import { useInvalidateFolders } from "../hooks/use-folder-tree";
import { canMoveFolderTo } from "../lib/tree";
import { FolderTreeOptions } from "./folder-tree-options";

/** Moves a folder (with everything in it) under another folder of the same project, or to its top level. */
export function MoveFolderDialog<F extends FolderLike>({
  open,
  onOpenChange,
  folder,
  tree,
  projectName,
  onMoved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  folder: { id: string; name: string; parentId: string | null };
  tree: readonly FolderTreeNode<F>[];
  projectName: string;
  onMoved?: () => void;
}) {
  const invalidate = useInvalidateFolders();
  const [target, setTarget] = useState<string | null>(folder.parentId);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) setTarget(folder.parentId);
  }, [open, folder.parentId]);

  async function confirm() {
    setBusy(true);
    try {
      await moveFolderClientApi(folder.id, target);
      await invalidate();
      toast.success("Folder moved.");
      onMoved?.();
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't move the folder.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Move “{folder.name}”</DialogTitle>
          <DialogDescription>Its items and sub-folders move with it. Who can see them doesn&apos;t change.</DialogDescription>
        </DialogHeader>
        <ul className="flex max-h-80 flex-col gap-0.5 overflow-auto">
          <li>
            <button
              type="button"
              onClick={() => setTarget(null)}
              className={cn(
                "hover:bg-accent flex w-full items-center gap-2 rounded-md px-3 py-1.5 text-left text-sm",
                target === null && "bg-accent",
              )}
            >
              <FolderRoot className="size-4 shrink-0" />
              <span className="flex-1 truncate">{projectName || "Untitled project"}</span>
              {target === null ? <Check className="size-4" /> : null}
            </button>
          </li>
          <FolderTreeOptions
            tree={tree}
            selected={target}
            onSelect={setTarget}
            disabled={(id) => !canMoveFolderTo(tree, folder.id, id)}
          />
        </ul>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={confirm} disabled={busy || target === folder.parentId}>
            Move
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
