"use client";

import { buildFolderTree, type FolderTreeNode } from "@octonote/shared";
import type { FolderDto } from "@octonote/api-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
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
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { invalidateItemLists, useInvalidateFolders, useWorkspaceFolders } from "@/features/folders/hooks/use-folder-tree";
import { moveFolderClientApi, reorderFoldersClientApi } from "@/features/folders/api/folders-client-api";
import {
  dropClasses,
  FolderDnd,
  isDragKeyUp,
  useFolderDraggable,
  useFolderDroppable,
  type DragData,
} from "@/features/folders/components/folder-dnd";
import type { DropPlan } from "@/features/folders/lib/dnd";
import { createResource, moveLibraryItem } from "@/features/library/operations";
import { selectFocusedItem, useIdeMounted, useIdeStore } from "@/features/ide/ide-store";
import { cn } from "@/lib/utils";

interface Entry {
  kind: "page" | "canvas" | "deck" | "stack" | "studio";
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
      ...(notes.data ?? []).map((n) => ({ kind: "page" as const, id: n.id, title: n.title, href: `/n/${n.id}`, icon: FileText, projectId: n.projectId, folderId: n.folderId ?? null })),
      ...(canvases.data ?? []).map((c) => ({ kind: "canvas" as const, id: c.id, title: c.title, href: `/c/${c.id}`, icon: LayoutGrid, projectId: c.projectId, folderId: c.folderId ?? null })),
      ...(decks.data ?? []).map((d) => ({ kind: "deck" as const, id: d.id, title: d.title, href: `/d/${d.id}`, icon: Presentation, projectId: d.projectId, folderId: d.folderId ?? null })),
      ...(stacks.data ?? []).map((s) => ({ kind: "stack" as const, id: s.id, title: s.name, href: `/stack/${s.id}`, icon: Columns2, projectId: s.projectId, folderId: s.folderId ?? null })),
      ...(studio.data?.items ?? []).map((it) => ({
        kind: "studio" as const,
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

  // Open IDE tabs follow renames made here or elsewhere (retitle skips ids that aren't open).
  useEffect(() => {
    const { retitle } = useIdeStore.getState();
    for (const n of notes.data ?? []) retitle(n.id, n.title);
    for (const c of canvases.data ?? []) retitle(c.id, c.title);
    for (const d of decks.data ?? []) retitle(d.id, d.title);
    for (const s of stacks.data ?? []) retitle(s.id, s.name);
  }, [notes.data, canvases.data, decks.data, stacks.data]);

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

  const queryClient = useQueryClient();
  const invalidateFolders = useInvalidateFolders();
  // Opens a folder or project (never closes it): while dragging over it, and after dropping in.
  const openWhileDragging = useCallback(
    (id: string) =>
      setOpen((prev) => {
        if (prev.includes(id)) return prev;
        const next = [...prev, id];
        try {
          localStorage.setItem(OPEN_KEY, JSON.stringify(next));
        } catch {
          // Private mode: the tree just won't remember.
        }
        return next;
      }),
    [],
  );
  const treeFor = useCallback((projectId: string) => trees.get(projectId) ?? [], [trees]);

  // Drag and drop inside one project; FolderDnd refuses drops on another project.
  async function onDrop(drag: DragData, plan: Exclude<DropPlan, { kind: "none" | "refused" }>) {
    if (plan.kind === "move-item") {
      const entry = drag.payload as Entry;
      await moveLibraryItem(entry.kind, entry.id, plan.projectId, plan.folderId);
      toast.success(plan.folderId ? "Moved to folder." : "Moved to the project's top level.");
      await invalidateItemLists(queryClient);
      router.refresh();
      return;
    }
    if (drag.subject.type !== "folder") return;
    const { folderId, projectId } = drag.subject;
    try {
      if (plan.move) await moveFolderClientApi(folderId, plan.parentId);
      if (plan.order) await reorderFoldersClientApi(projectId, plan.order);
    } finally {
      void invalidateFolders();
    }
    if (plan.move) toast.success(plan.parentId ? "Moved to folder." : "Moved to the project's top level.");
    if (plan.parentId) openWhileDragging(plan.parentId);
  }

  // In the IDE the highlighted row is the focused tab, not the page.
  const ide = useIdeMounted();
  const ideFocusedId = useIdeStore((s) => selectFocusedItem(s)?.id ?? null);
  const itemRows = (items: Entry[]) =>
    items.map((e) => (
      <EntryRow
        key={e.id}
        entry={e}
        active={ide ? ideFocusedId === e.id : pathname === e.href || pathname.startsWith(`${e.href}/`)}
      />
    ));

  /** A folder inside a project: click opens or closes it here, double-click opens it on the project page. */
  const folderBranch = (projectId: string, node: FolderTreeNode<FolderDto>): React.ReactNode => {
    const { id } = node.folder;
    const isOpen = open.includes(id);
    const items = byFolder.get(id) ?? [];
    const count = countIn(id, node.children);
    return (
      <SidebarMenuSubItem key={id}>
        <FolderRowButton
          projectId={projectId}
          folder={node.folder}
          isOpen={isOpen}
          count={count}
          onToggle={() => toggle(id)}
          onOpenPage={() => router.push(`/project/${projectId}?folder=${id}`)}
          onDragHold={() => openWhileDragging(id)}
        />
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
    const active = href !== null && pathname === href;
    const count = items.length + tree.reduce((sum, n) => sum + countIn(n.folder.id, n.children), 0);
    return (
      <SidebarMenuItem key={id}>
        <ProjectRowButton
          // "Not in a project" is a drop target too, so dropping there shows it's not allowed.
          projectId={id === LOOSE ? null : id}
          name={name}
          icon={isOpen ? openIcon : icon}
          isOpen={isOpen}
          active={active}
          count={count}
          onToggle={() => toggle(id)}
          onOpenPage={href ? () => router.push(href) : undefined}
          onDragHold={() => openWhileDragging(id)}
        />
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
      <FolderDnd treeFor={treeFor} onDrop={onDrop}>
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
      </FolderDnd>
    </SidebarGroup>
  );
}

/** While something is held over a closed folder or project, it opens after a moment. */
function useOpenOnHold(holding: boolean, open: () => void) {
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    if (!holding) return;
    const t = setTimeout(() => latest.current(), 600);
    return () => clearTimeout(t);
  }, [holding]);
}

/**
 * An item in the tree; it drags to folders of its own project (items in no project don't drag).
 * While the IDE is open a click opens it as a tab (alt-click: side by side);
 * cmd/ctrl/shift-click and middle-click still open the page as usual.
 */
function EntryRow({ entry, active }: { entry: Entry; active: boolean }) {
  const ide = useIdeMounted();
  const openItem = useIdeStore((s) => s.openItem);
  const onClick = (e: React.MouseEvent) => {
    if (!ide || entry.kind === "studio" || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    openItem({ kind: entry.kind, id: entry.id, title: entry.title }, { side: e.altKey });
  };
  const drag = useFolderDraggable(
    `nav-item:${entry.kind}:${entry.id}`,
    {
      subject: { type: "item", projectId: entry.projectId, folderId: entry.folderId },
      label: entry.title || "Untitled",
      icon: entry.icon,
      payload: entry,
    },
    !entry.projectId,
  );
  return (
    <SidebarMenuSubItem ref={drag.setNodeRef} {...drag.pointer} className={cn(drag.isDragging && "opacity-40")}>
      <SidebarMenuSubButton asChild isActive={active}>
        <Link href={entry.href} title={entry.title || "Untitled"} draggable={false} {...drag.handle} onClick={onClick}>
          <entry.icon strokeWidth={1.8} />
          <span>{entry.title || "Untitled"}</span>
        </Link>
      </SidebarMenuSubButton>
    </SidebarMenuSubItem>
  );
}

function FolderRowButton({
  projectId,
  folder,
  isOpen,
  count,
  onToggle,
  onOpenPage,
  onDragHold,
}: {
  projectId: string;
  folder: FolderDto;
  isOpen: boolean;
  count: number;
  onToggle: () => void;
  onOpenPage: () => void;
  onDragHold: () => void;
}) {
  const Icon = isOpen ? FolderOpen : Folder;
  const drag = useFolderDraggable(`nav-folder:${folder.id}`, {
    subject: { type: "folder", projectId, folderId: folder.id },
    label: folder.name,
    icon: Folder,
  });
  const drop = useFolderDroppable(`nav-into:${folder.id}`, {
    target: { projectId, folderId: folder.id },
    label: folder.name,
    edges: "y",
  });
  useOpenOnHold(drop.zone === "into" && !isOpen, onDragHold);
  return (
    <SidebarMenuSubButton asChild className={cn(drag.isDragging && "opacity-40", dropClasses(drop.zone))}>
      <button
        ref={(node) => {
          drag.setNodeRef(node);
          drop.setNodeRef(node);
        }}
        type="button"
        {...drag.pointer}
        {...drag.handle}
        onClick={onToggle}
        onDoubleClick={onOpenPage}
        // Space picks it up to drag; the keyup that follows isn't a click.
        onKeyUp={(e) => isDragKeyUp(e) && e.preventDefault()}
        title="Double-click to open"
        aria-expanded={isOpen}
        className="w-full"
      >
        <ChevronRight className={cn("text-muted-foreground transition-transform", isOpen && "rotate-90")} />
        <Icon strokeWidth={1.8} />
        <span className="min-w-0 flex-1 truncate text-left">{folder.name}</span>
        <span className="text-muted-foreground ml-auto text-xs tabular-nums">{count || ""}</span>
      </button>
    </SidebarMenuSubButton>
  );
}

/** A project's row: things dropped on it go to its top level (from inside that project only). */
function ProjectRowButton({
  projectId,
  name,
  icon: Icon,
  isOpen,
  active,
  count,
  onToggle,
  onOpenPage,
  onDragHold,
}: {
  projectId: string | null;
  name: string;
  icon: LucideIcon;
  isOpen: boolean;
  active: boolean;
  count: number;
  onToggle: () => void;
  onOpenPage?: () => void;
  onDragHold: () => void;
}) {
  const drop = useFolderDroppable(`nav-root:${projectId ?? LOOSE}`, {
    target: { projectId, folderId: null },
    label: name,
  });
  useOpenOnHold(drop.zone === "into" && !isOpen, onDragHold);
  return (
    <SidebarMenuButton
      ref={drop.setNodeRef}
      isActive={active}
      onClick={onToggle}
      // Double-click opens the project (the two clicks toggle it back as it was).
      onDoubleClick={onOpenPage}
      title={onOpenPage ? "Double-click to open" : undefined}
      aria-expanded={isOpen}
      className={cn("h-8 gap-2 rounded-md px-2 text-sm [&>svg]:size-4", dropClasses(drop.zone))}
    >
      <ChevronRight className={cn("text-muted-foreground transition-transform", isOpen && "rotate-90")} />
      <Icon strokeWidth={1.8} />
      <span className="truncate">{name}</span>
      <span className="text-muted-foreground ml-auto text-xs tabular-nums">{count || ""}</span>
    </SidebarMenuButton>
  );
}
