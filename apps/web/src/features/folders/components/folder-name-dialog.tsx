"use client";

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
import { Input } from "@/components/ui/input";
import { createFolderClientApi, renameFolderClientApi } from "../api/folders-client-api";
import { useInvalidateFolders } from "../hooks/use-folder-tree";

/** The name field both New folder and Rename use. */
function FolderNameDialog({
  open,
  onOpenChange,
  title,
  description,
  initialName,
  actionLabel,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  initialName: string;
  actionLabel: string;
  onSubmit: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState(initialName);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) setName(initialName);
  }, [open, initialName]);

  const trimmed = name.trim();
  async function submit() {
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      await onSubmit(trimmed);
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save the folder.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={120}
            placeholder="Folder name"
            aria-label="Folder name"
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
          />
          <DialogFooter className="mt-4">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!trimmed || busy}>
              {busy ? "Saving…" : actionLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** A folder at `parentId` (null: the project's top level). */
export function NewFolderDialog({
  open,
  onOpenChange,
  projectId,
  parentId,
  parentName,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  parentId: string | null;
  /** Shown as "Inside <name>" when making a sub-folder. */
  parentName?: string;
  onCreated?: (folderId: string) => void;
}) {
  const invalidate = useInvalidateFolders();
  return (
    <FolderNameDialog
      open={open}
      onOpenChange={onOpenChange}
      title="New folder"
      description={parentId && parentName ? `Inside ${parentName}.` : undefined}
      initialName="Untitled folder"
      actionLabel="Create"
      onSubmit={async (name) => {
        const folder = await createFolderClientApi(projectId, name, parentId);
        await invalidate();
        onCreated?.(folder.id);
      }}
    />
  );
}

export function RenameFolderDialog({
  open,
  onOpenChange,
  folder,
  onRenamed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  folder: { id: string; name: string };
  onRenamed?: () => void;
}) {
  const invalidate = useInvalidateFolders();
  return (
    <FolderNameDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Rename folder"
      initialName={folder.name}
      actionLabel="Rename"
      onSubmit={async (name) => {
        await renameFolderClientApi(folder.id, name);
        await invalidate();
        onRenamed?.();
      }}
    />
  );
}
