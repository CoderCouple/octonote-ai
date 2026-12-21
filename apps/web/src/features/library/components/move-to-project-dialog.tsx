"use client";

import { useQuery } from "@tanstack/react-query";
import { buildFolderTree } from "@octonote/shared";
import { Check, ChevronRight, Folder, Inbox } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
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
import { FolderTreeOptions } from "@/features/folders/components/folder-tree-options";
import { useWorkspaceFolders } from "@/features/folders/hooks/use-folder-tree";
import { listProjectsClientApi } from "@/features/projects/api/projects-client-api";
import { projectKeys } from "@/features/projects/constants";
import { cn } from "@/lib/utils";

interface MoveToProjectDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  currentProjectId: string | null;
  /** The item's folder in its project; null at the top level. */
  currentFolderId?: string | null;
  /** "Move to folder" inside a project; "Move to project" elsewhere. */
  title?: string;
  /** `folderId` null: the project's top level (or no project). */
  onMove: (projectId: string | null, folderId: string | null) => Promise<void>;
}

/**
 * Pick a project, or one of its folders: each project opens into its folder
 * tree (the item's own project starts open).
 */
export function MoveToProjectDialog({
  open,
  onOpenChange,
  workspaceId,
  currentProjectId,
  currentFolderId = null,
  title = "Move to project",
  onMove,
}: MoveToProjectDialogProps) {
  const projects = useQuery({
    queryKey: projectKeys.list(workspaceId),
    queryFn: () => listProjectsClientApi(workspaceId),
    enabled: open,
  });
  const folders = useWorkspaceFolders(workspaceId, open);
  const trees = useMemo(() => {
    const byProject = new Map<string, NonNullable<typeof folders.data>>();
    for (const f of folders.data ?? []) byProject.set(f.projectId, [...(byProject.get(f.projectId) ?? []), f]);
    return new Map([...byProject].map(([id, list]) => [id, buildFolderTree(list)]));
  }, [folders.data]);

  const [target, setTarget] = useState<{ projectId: string | null; folderId: string | null }>({
    projectId: currentProjectId,
    folderId: currentFolderId,
  });
  const [expanded, setExpanded] = useState<string[]>(currentProjectId ? [currentProjectId] : []);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setTarget({ projectId: currentProjectId, folderId: currentFolderId });
    setExpanded(currentProjectId ? [currentProjectId] : []);
  }, [open, currentProjectId, currentFolderId]);

  const unchanged = target.projectId === currentProjectId && target.folderId === currentFolderId;
  // Access comes from the project, so only a change of project changes who can see it.
  const projectChanges = target.projectId !== currentProjectId;

  async function confirm() {
    setBusy(true);
    try {
      await onMove(target.projectId, target.folderId);
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't move.");
    } finally {
      setBusy(false);
    }
  }

  const toggle = (id: string) =>
    setExpanded((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const sortedProjects = [...(projects.data ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  const rowClass = (on: boolean) =>
    cn("hover:bg-accent flex w-full items-center gap-2 rounded-md py-1.5 pr-3 text-left text-sm", on && "bg-accent");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {projectChanges
              ? "Anyone the project is shared with gets the same access to this item, and if the project is published, this item becomes public too."
              : "Folders only organise a project: who can see the item stays the same."}
          </DialogDescription>
        </DialogHeader>
        <ul className="flex max-h-80 flex-col gap-0.5 overflow-auto">
          <li>
            <button
              type="button"
              onClick={() => setTarget({ projectId: null, folderId: null })}
              className={cn(rowClass(target.projectId === null), "pl-9")}
            >
              <Inbox className="size-4 shrink-0" />
              <span className="flex-1 truncate">No project</span>
              {target.projectId === null ? <Check className="size-4" /> : null}
            </button>
          </li>
          {sortedProjects.map((p) => {
            const tree = trees.get(p.id) ?? [];
            const isOpen = expanded.includes(p.id);
            const on = target.projectId === p.id && target.folderId === null;
            return (
              <li key={p.id}>
                <div className="flex items-center">
                  {tree.length ? (
                    <button
                      type="button"
                      onClick={() => toggle(p.id)}
                      aria-label={isOpen ? `Close ${p.name}` : `Open ${p.name}`}
                      aria-expanded={isOpen}
                      className="text-muted-foreground hover:text-foreground-strong grid size-7 shrink-0 place-items-center rounded-md"
                    >
                      <ChevronRight className={cn("size-4 transition-transform", isOpen && "rotate-90")} />
                    </button>
                  ) : (
                    <span className="size-7 shrink-0" aria-hidden />
                  )}
                  <button
                    type="button"
                    onClick={() => setTarget({ projectId: p.id, folderId: null })}
                    className={cn(rowClass(on), "pl-2")}
                  >
                    <Folder className="size-4 shrink-0" />
                    <span className="flex-1 truncate">{p.name || "Untitled project"}</span>
                    {on ? <Check className="size-4" /> : null}
                  </button>
                </div>
                {isOpen && tree.length ? (
                  <ul className="flex flex-col gap-0.5 pt-0.5">
                    <FolderTreeOptions
                      tree={tree}
                      indent={0.75}
                      selected={target.projectId === p.id ? target.folderId : null}
                      onSelect={(folderId) => setTarget({ projectId: p.id, folderId })}
                    />
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={confirm} disabled={busy || unchanged}>
            Move
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
