"use client";

import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ConfirmActionDialog } from "@/components/confirm-action-dialog";
import { deleteFolderClientApi } from "../api/folders-client-api";
import { invalidateItemLists, useInvalidateFolders } from "../hooks/use-folder-tree";

/** Deleting a folder never deletes what's in it: items and sub-folders move up a level. */
export function DeleteFolderDialog({
  open,
  onOpenChange,
  folder,
  parentName,
  onDeleted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  folder: { id: string; name: string };
  /** The parent folder's name, or the project's when the folder is at the top level. */
  parentName: string;
  onDeleted?: () => void;
}) {
  const invalidate = useInvalidateFolders();
  const queryClient = useQueryClient();
  return (
    <ConfirmActionDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Delete “${folder.name}”?`}
      description={`Items and sub-folders move up to ${parentName}. Nothing in it is deleted.`}
      actionLabel="Delete folder"
      onConfirm={async () => {
        try {
          await deleteFolderClientApi(folder.id);
          // Its items moved up a level too.
          await Promise.all([invalidate(), invalidateItemLists(queryClient)]);
          toast.success("Folder deleted.");
          onDeleted?.();
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Couldn't delete the folder.");
        }
      }}
    />
  );
}
