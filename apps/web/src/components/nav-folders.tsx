"use client";

import { useQuery } from "@tanstack/react-query";
import {
  ChevronRight,
  Columns2,
  FileText,
  Folder,
  FolderOpen,
  Inbox,
  LayoutGrid,
  Loader2,
  type LucideIcon,
  Plus,
  Presentation,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import {
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from "@/components/ui/sidebar";
import { handlePlanLimit } from "@/features/billing";
import { canvasKeys } from "@/features/canvas/constants";
import { listCanvasesClientApi } from "@/features/canvas/api/canvases-client-api";
import { listDecksClientApi } from "@/features/decks/api/decks-client-api";
import { listProjectsClientApi } from "@/features/projects/api/projects-client-api";
import { projectKeys } from "@/features/projects/constants";
import { listNotesClientApi } from "@/features/notes/api/notes-client-api";
import { noteKeys } from "@/features/notes/constants";
import { listStacksClientApi } from "@/features/stacks/api/stacks-client-api";
import { stackKeys } from "@/features/stacks/constants";
import { studioApi, studioKeys } from "@/features/studio/api";
import { KIND_ICON as STUDIO_KIND_ICON } from "@/features/studio/kinds";
import { createResource } from "@/features/library/operations";
import { cn } from "@/lib/utils";

interface Entry {
  id: string;
  title: string;
  href: string;
  icon: LucideIcon;
  /** The project (folder) it's in; null when it's in none. */
  folderId: string | null;
  /** Interactive components sort after the notes, canvases, decks and stacks. */
  late?: boolean;
}

const OPEN_KEY = "octonote:sidebar-open-folders";
const LOOSE = "loose";

function readOpen(): string[] {
  try {
    const raw = localStorage.getItem(OPEN_KEY);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

/**
 * The workspace as a tree: each project (folder) with the notes, canvases,
 * decks, stacks and interactive components in it, then everything
 * that's in no project.
 */
/** "+ New project" at the end of the tree: makes an untitled project and opens it to be named. */
function NewProjectRow({ workspaceId }: { workspaceId: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  async function create() {
    setPending(true);
    try {
      router.push(await createResource("project", workspaceId));
    } catch (err) {
      // Free limit reached → the upgrade dialog instead of an error.
      if (!handlePlanLimit(err)) toast.error(err instanceof Error ? err.message : "Couldn't create the project.");
    } finally {
      setPending(false);
    }
  }
  return (
    <SidebarMenuItem>
      <SidebarMenuButton onClick={create} disabled={pending} className="text-muted-foreground hover:text-foreground h-8 gap-2 rounded-md px-2 text-sm [&>svg]:size-4">
        <span className="size-4" aria-hidden />
        {pending ? <Loader2 className="animate-spin" /> : <Plus strokeWidth={1.8} />}
        <span>New project</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

export function NavFolders({ workspaceId }: { workspaceId: string }) {
  const pathname = usePathname();
  const router = useRouter();
  const folders = useQuery({ queryKey: projectKeys.list(workspaceId), queryFn: () => listProjectsClientApi(workspaceId) });
  const notes = useQuery({ queryKey: noteKeys.list(workspaceId), queryFn: () => listNotesClientApi(workspaceId) });
  const canvases = useQuery({ queryKey: canvasKeys.list(workspaceId), queryFn: () => listCanvasesClientApi(workspaceId) });
  const stacks = useQuery({ queryKey: stackKeys.list(workspaceId), queryFn: () => listStacksClientApi(workspaceId) });
  const decks = useQuery({ queryKey: ["decks", "list", workspaceId], queryFn: () => listDecksClientApi(workspaceId) });
  const studio = useQuery({ queryKey: studioKeys.list(workspaceId), queryFn: () => studioApi.list(workspaceId) });

  const [open, setOpen] = useState<string[]>([]);
  useEffect(() => setOpen(readOpen()), []);
  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      try {
        localStorage.setItem(OPEN_KEY, JSON.stringify(next));
      } catch {
        // Private mode: the tree just won't remember.
      }
      return next;
    });

  const byFolder = useMemo(() => {
    const entries: Entry[] = [
      ...(notes.data ?? []).map((n) => ({ id: n.id, title: n.title, href: `/n/${n.id}`, icon: FileText, folderId: n.projectId })),
      ...(canvases.data ?? []).map((c) => ({ id: c.id, title: c.title, href: `/c/${c.id}`, icon: LayoutGrid, folderId: c.projectId })),
      ...(decks.data ?? []).map((d) => ({ id: d.id, title: d.title, href: `/d/${d.id}`, icon: Presentation, folderId: d.projectId })),
      ...(stacks.data ?? []).map((s) => ({ id: s.id, title: s.name, href: `/stack/${s.id}`, icon: Columns2, folderId: s.projectId })),
      ...(studio.data?.items ?? []).map((it) => ({
        id: it.id,
        title: it.title,
        href: `/workspace/interactivity/${it.id}`,
        icon: STUDIO_KIND_ICON[it.kind],
        folderId: it.projectId,
        late: true,
      })),
    ];
    const map = new Map<string, Entry[]>();
    for (const e of entries) {
      const key = e.folderId ?? LOOSE;
      map.set(key, [...(map.get(key) ?? []), e]);
    }
    for (const list of map.values())
      list.sort((a, b) => Number(!!a.late) - Number(!!b.late) || (a.title || "Untitled").localeCompare(b.title || "Untitled"));
    return map;
  }, [notes.data, canvases.data, decks.data, stacks.data, studio.data]);

  const loading = folders.isPending || notes.isPending || canvases.isPending || stacks.isPending || decks.isPending;
  const sortedFolders = [...(folders.data ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  const loose = byFolder.get(LOOSE) ?? [];

  const branch = (id: string, name: string, href: string | null, icon: LucideIcon, openIcon: LucideIcon, items: Entry[]) => {
    const isOpen = open.includes(id);
    const Icon = isOpen ? openIcon : icon;
    const active = href !== null && pathname === href;
    return (
      <SidebarMenuItem key={id}>
        <SidebarMenuButton
          isActive={active}
          onClick={() => toggle(id)}
          // Double-click opens the project (the two clicks toggle it back as it was).
          onDoubleClick={href ? () => router.push(href) : undefined}
          title={href ? "Double-click to open" : undefined}
          aria-expanded={isOpen}
          className="h-8 gap-2 rounded-md px-2 text-sm [&>svg]:size-4"
        >
          <ChevronRight className={cn("text-muted-foreground transition-transform", isOpen && "rotate-90")} />
          <Icon strokeWidth={1.8} />
          <span className="truncate">{name}</span>
          <span className="text-muted-foreground ml-auto text-xs tabular-nums">{items.length || ""}</span>
        </SidebarMenuButton>
        {isOpen ? (
          <SidebarMenuSub className="mr-0 pr-0">
            {items.map((e) => (
              <SidebarMenuSubItem key={e.id}>
                <SidebarMenuSubButton asChild isActive={pathname === e.href || pathname.startsWith(`${e.href}/`)}>
                  <Link href={e.href} title={e.title || "Untitled"}>
                    <e.icon strokeWidth={1.8} />
                    <span>{e.title || "Untitled"}</span>
                  </Link>
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            ))}
            {items.length === 0 ? (
              <li className="text-muted-foreground px-2 py-1 text-xs">Empty</li>
            ) : null}
          </SidebarMenuSub>
        ) : null}
      </SidebarMenuItem>
    );
  };

  return (
    <SidebarGroup aria-label="Projects" className="px-3 pt-2">
      <SidebarMenu className="gap-0.5">
        {loading ? (
          Array.from({ length: 4 }, (_, i) => (
            <SidebarMenuItem key={i}>
              <SidebarMenuSkeleton showIcon />
            </SidebarMenuItem>
          ))
        ) : (
          <>
            {sortedFolders.map((f) => branch(f.id, f.name, `/project/${f.id}`, Folder, FolderOpen, byFolder.get(f.id) ?? []))}
            {sortedFolders.length === 0 ? (
              <li className="text-muted-foreground px-2.5 py-1 text-xs">No projects yet</li>
            ) : null}
            {loose.length ? branch(LOOSE, "Not in a project", null, Inbox, Inbox, loose) : null}
            <NewProjectRow workspaceId={workspaceId} />
          </>
        )}
      </SidebarMenu>
    </SidebarGroup>
  );
}
