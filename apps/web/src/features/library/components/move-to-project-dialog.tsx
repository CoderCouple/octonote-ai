"use client";

import { useQuery } from "@tanstack/react-query";
import { Folder, Check, Inbox } from "lucide-react";
import { useState } from "react";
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
import { listProjectsClientApi } from "@/features/projects/api/projects-client-api";
import { projectKeys } from "@/features/projects/constants";
import { cn } from "@/lib/utils";

interface MoveToProjectDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  currentProjectId: string | null;
  onMove: (projectId: string | null) => Promise<void>;
}

export function MoveToProjectDialog({
  open,
  onOpenChange,
  workspaceId,
  currentProjectId,
  onMove,
}: MoveToProjectDialogProps) {
  const projects = useQuery({
    queryKey: projectKeys.list(workspaceId),
    queryFn: () => listProjectsClientApi(workspaceId),
    enabled: open,
  });
  const [target, setTarget] = useState<string | null>(currentProjectId);
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setBusy(true);
    try {
      await onMove(target);
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't move.");
    } finally {
      setBusy(false);
    }
  }

  const options = [
    { id: null, name: "No project", icon: Inbox },
    ...(projects.data ?? []).map((n) => ({
      id: n.id,
      name: n.name,
      icon: Folder,
    })),
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Move to project</DialogTitle>
          <DialogDescription>
            Anyone the project is shared with gets the same access to this
            item, and if the project is published, this item becomes public
            too.
          </DialogDescription>
        </DialogHeader>
        <ul className="flex max-h-72 flex-col gap-1 overflow-auto">
          {options.map((o) => (
            <li key={o.id ?? "none"}>
              <button
                type="button"
                onClick={() => setTarget(o.id)}
                className={cn(
                  "hover:bg-accent flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm",
                  target === o.id && "bg-accent",
                )}
              >
                <o.icon className="size-4 shrink-0" />
                <span className="flex-1 truncate">{o.name}</span>
                {target === o.id ? <Check className="size-4" /> : null}
              </button>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            onClick={confirm}
            disabled={busy || target === currentProjectId}
          >
            Move
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
