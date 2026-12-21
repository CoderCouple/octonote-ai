"use client";

import {
  Folder,
  FolderPlus,
  ChevronDown,
  FileText,
  Columns2,
  LayoutGrid,
  Loader2,
  Plus,
  Presentation,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ResourceKind } from "@/features/sharing";
import { handlePlanLimit } from "@/features/billing";
import { createResource } from "../operations";

const LABEL: Record<ResourceKind, string> = {
  page: "New note",
  canvas: "New canvas",
  stack: "New stack",
  project: "New project",
  deck: "New deck",
};

const KIND_ICON: Record<ResourceKind, typeof FileText> = {
  page: FileText,
  canvas: LayoutGrid,
  stack: Columns2,
  project: Folder,
  deck: Presentation,
};

const MENU_LABEL: Record<ResourceKind, string> = {
  page: "Note",
  canvas: "Canvas",
  stack: "Stack",
  project: "Project",
  deck: "Deck",
};

/** One click: create an "Untitled" resource and open it; rename happens inline there. */
export function CreateButton({
  kind,
  workspaceId,
  projectId,
  variant = "default",
}: {
  kind: ResourceKind;
  workspaceId: string;
  projectId?: string;
  variant?: "default" | "outline";
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function create() {
    setPending(true);
    try {
      router.push(await createResource(kind, workspaceId, projectId));
    } catch (err) {
      // Free limit reached → the upgrade dialog instead of an error.
      if (!handlePlanLimit(err)) {
        toast.error(err instanceof Error ? err.message : "Couldn't create.");
      }
      setPending(false);
    }
  }

  return (
    <Button
      variant={variant}
      onClick={create}
      disabled={pending}
      className="gap-1.5"
    >
      {pending ? (
        <Loader2 className="size-4 animate-spin" />
      ) : (
        <Plus className="size-4" />
      )}
      {LABEL[kind]}
    </Button>
  );
}

/** "New ▾" menu for places that hold several kinds (inside a project). */
export function CreateMenu({
  kinds,
  workspaceId,
  projectId,
  folderId,
  onNewFolder,
  extra,
}: {
  kinds: ResourceKind[];
  workspaceId: string;
  projectId?: string;
  /** The open folder of that project: new items go in it. */
  folderId?: string | null;
  /** Shows "Folder" after the kinds (a project's page, while another level fits). */
  onNewFolder?: () => void;
  /** More menu entries after a divider (a project's "Interactivity" submenu). */
  extra?: ReactNode;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function create(kind: ResourceKind) {
    setPending(true);
    try {
      router.push(await createResource(kind, workspaceId, projectId, folderId));
    } catch (err) {
      // Free limit reached → the upgrade dialog instead of an error.
      if (!handlePlanLimit(err)) {
        toast.error(err instanceof Error ? err.message : "Couldn't create.");
      }
      setPending(false);
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button disabled={pending} className="gap-1.5">
          {pending ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Plus className="size-4" />
          )}
          New
          <ChevronDown className="size-4 opacity-70" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        {kinds.map((kind) => {
          const Icon = KIND_ICON[kind];
          return (
            <DropdownMenuItem key={kind} onSelect={() => create(kind)}>
              <Icon className="size-4" />
              {MENU_LABEL[kind]}
            </DropdownMenuItem>
          );
        })}
        {onNewFolder ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onNewFolder}>
              <FolderPlus className="size-4" />
              Folder
            </DropdownMenuItem>
          </>
        ) : null}
        {extra ? (
          <>
            <DropdownMenuSeparator />
            {extra}
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
