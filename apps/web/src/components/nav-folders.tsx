"use client";

import { buildFolderTree, type FolderTreeNode } from "@octonote/shared";
import type { FolderDto } from "@octonote/api-client";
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
import { useWorkspaceFolders } from "@/features/folders/hooks/use-folder-tree";
import { createResource } from "@/features/library/operations";
import { cn } from "@/lib/utils";

interface Entry {
  id: string;
  title: string;
  href: string;
  icon: LucideIcon;
  /** The project it's in; null when it's in none. */
  projectId: string | null;
  /** The folder of that project it's in; null at the project's top level. */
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

/**
 * The workspace as a tree: each project with its folders (any depth) and
 * then the notes, canvases, decks, stacks and interactive components at
 * that level, then everything that's in no project.
 */
export function NavFolders({ workspaceId }: { workspaceId: string }) {
  const pathname = usePathname();
  const router = useRouter();
  const projects = useQuery({ queryKey: projectKeys.list(workspaceId), queryFn: () => listProjectsClientApi(workspaceId) });
  // Every folder in the workspace in one query; each project's tree is built from it.
  const folders = useWorkspaceFolders(workspaceId);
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
      ...(notes.data ?? []).map((n) => ({ id: n.id, title: n.title, href: `/n/${n.id}`, icon: FileText, projectId: n.projectId, folderId: n.folderId ?? null })),
      ...(canvases.data ?? []).map((c) => ({ id: c.id, title: c.title, href: `/c/${c.id}`, icon: LayoutGrid, projectId: c.projectId, folderId: c.folderId ?? null })),
      ...(decks.data ?? []).map((d) => ({ id: d.id, title: d.title, href: `/d/${d.id}`, icon: Presentation, projectId: d.projectId, folderId: d.folderId ?? null })),
      ...(stacks.data ?? []).map((s) => ({ id: s.id, title: s.name, href: `/stack/${s.id}`, icon: Columns2, projectId: s.projectId, folderId: s.folderId ?? null })),
      ...(studio.data?.items ?? []).map((it) => ({
        id: it.id,
        title: it.title,
        href: `/workspace/interactivity/${it.id}`,
        icon: STUDIO_KIND_ICON[it.kind],
        projectId: it.projectId,
        folderId: it.folderId ?? null,
        late: true,
      })),
    ];
    const known = new Set((folders.data ?? []).map((f) => f.id));
    const map = new Map<string, Entry[]>();
    for (const e of entries) {
      // By folder, else by project; a folder not (yet) loaded counts as its project's top level.
      const key = (e.folderId && known.has(e.folderId) ? e.folderId : e.projectId) ?? LOOSE;
      map.set(key, [...(map.get(key) ?? []), e]);
    }
    for (const list of map.values())
      list.sort((a, b) => Number(!!a.late) - Number(!!b.late) || (a.title || "Untitled").localeCompare(b.title || "Untitled"));
    return map;
  }, [notes.data, canvases.data, decks.data, stacks.data, studio.data, folders.data]);

  const trees = useMemo(() => {
    const byProject = new Map<string, FolderDto[]>();
    for (const f of folders.data ?? []) byProject.set(f.projectId, [...(byProject.get(f.projectId) ?? []), f]);
    return new Map([...byProject].map(([id, list]) => [id, buildFolderTree(list)]));
  }, [folders.data]);

  // Folders load on their own: until they do (or if they fail), projects show their items flat.
  const loading = projects.isPending || notes.isPending || canvases.isPending || stacks.isPending || decks.isPending;
  const sortedProjects = [...(projects.data ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  const loose = byFolder.get(LOOSE) ?? [];

  /** Items under a folder or project, sub-folders included (the count on its row). */
  const countIn = (id: string, nodes: readonly FolderTreeNode<FolderDto>[]): number =>
    (byFolder.get(id)?.length ?? 0) + nodes.reduce((sum, n) => sum + countIn(n.folder.id, n.children), 0);

  const itemRows = (items: Entry[]) =>
    items.map((e) => (
      <SidebarMenuSubItem key={e.id}>
        <SidebarMenuSubButton asChild isActive={pathname === e.href || pathname.startsWith(`${e.href}/`)}>
          <Link href={e.href} title={e.title || "Untitled"}>
            <e.icon strokeWidth={1.8} />
            <span>{e.title || "Untitled"}</span>
          </Link>
        </SidebarMenuSubButton>
      </SidebarMenuSubItem>
    ));

  /** A folder inside a project: click opens or closes it here, double-click opens it on the project page. */
  const folderBranch = (projectId: string, node: FolderTreeNode<FolderDto>): React.ReactNode => {
    const { id, name } = node.folder;
    const isOpen = open.includes(id);
    const Icon = isOpen ? FolderOpen : Folder;
    const items = byFolder.get(id) ?? [];
    const count = countIn(id, node.children);
    return (
      <SidebarMenuSubItem key={id}>
        <SidebarMenuSubButton asChild>
          <button
            type="button"
            onClick={() => toggle(id)}
            onDoubleClick={() => router.push(`/project/${projectId}?folder=${id}`)}
            title="Double-click to open"
            aria-expanded={isOpen}
            className="w-full"
          >
            <ChevronRight className={cn("text-muted-foreground transition-transform", isOpen && "rotate-90")} />
            <Icon strokeWidth={1.8} />
            <span className="min-w-0 flex-1 truncate text-left">{name}</span>
            <span className="text-muted-foreground ml-auto text-xs tabular-nums">{count || ""}</span>
          </button>
        </SidebarMenuSubButton>
        {isOpen ? (
          // Each level indents a little less than the project's own list, so deep trees still fit.
          <SidebarMenuSub className="mr-0 ml-2 pr-0 pl-1.5">
            {node.children.map((c) => folderBranch(projectId, c))}
            {itemRows(items)}
            {node.children.length === 0 && items.length === 0 ? (
              <li className="text-muted-foreground px-2 py-1 text-xs">Empty</li>
            ) : null}
          </SidebarMenuSub>
        ) : null}
      </SidebarMenuSubItem>
    );
  };

  const branch = (
    id: string,
    name: string,
    href: string | null,
    icon: LucideIcon,
    openIcon: LucideIcon,
    items: Entry[],
    tree: readonly FolderTreeNode<FolderDto>[] = [],
  ) => {
    const isOpen = open.includes(id);
    const Icon = isOpen ? openIcon : icon;
    const active = href !== null && pathname === href;
    const count = items.length + tree.reduce((sum, n) => sum + countIn(n.folder.id, n.children), 0);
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
          <span className="text-muted-foreground ml-auto text-xs tabular-nums">{count || ""}</span>
        </SidebarMenuButton>
        {isOpen ? (
          <SidebarMenuSub className="mr-0 pr-0">
            {tree.map((n) => folderBranch(id, n))}
            {itemRows(items)}
            {items.length === 0 && tree.length === 0 ? (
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
            {sortedProjects.map((p) =>
              branch(p.id, p.name, `/project/${p.id}`, Folder, FolderOpen, byFolder.get(p.id) ?? [], trees.get(p.id)),
            )}
            {sortedProjects.length === 0 ? (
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
