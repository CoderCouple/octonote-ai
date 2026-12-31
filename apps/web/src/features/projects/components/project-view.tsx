"use client";

import {
  flattenFolderTree,
  folderPath,
  STUDIO_KIND_LABEL,
  type FolderTreeNode,
  type StudioKind,
} from "@octonote/shared";
import type { FolderDto } from "@octonote/api-client";
import { Folder, FolderInput, FolderPlus, PanelsTopLeft, Pencil, Trash2 } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { EditableTitle } from "@/components/editable-title";
import { MakeDeckButton } from "@/features/decks";
import { FocusHeader } from "@/components/focus-header";
import {
  canNestUnder,
  DeleteFolderDialog,
  FolderBreadcrumbs,
  FolderDnd,
  folderKeys,
  invalidateItemLists,
  moveFolderClientApi,
  MoveFolderDialog,
  NewFolderDialog,
  RenameFolderDialog,
  reorderFoldersClientApi,
  useFolderTree,
  useInvalidateFolders,
  withOrder,
  type DragData,
  type DropPlan,
} from "@/features/folders";
import {
  accessOf,
  CreateMenu,
  LibraryTable,
  moveLibraryItem,
  type LibraryDnd,
  type LibraryFolder,
  type LibraryRow,
} from "@/features/library";
import {
  can,
  PublishedViaBadge,
  ShareDialog,
  type AccessRole,
} from "@/features/sharing";
import { KIND_ICON as STUDIO_KIND_ICON, StudioKindSubmenu } from "@/features/studio/kinds";
import { NewItemDialog } from "@/features/studio/new-item-dialog";
import { updateProjectClientApi } from "../api/projects-client-api";
import type { ProjectContents } from "../types";
import { firstImageUrl, previewFromMarkdown } from "@octonote/shared";

export function ProjectView({
  contents,
  myRole,
  leading,
}: {
  contents: ProjectContents;
  myRole: AccessRole;
  leading?: React.ReactNode;
}) {
  const { project } = contents;
  const editable = can.edit(myRole);
  const [name, setName] = useState(project.name);
  // The format picked from New ▸ Interactivity; the make dialog is open while set.
  const [making, setMaking] = useState<StudioKind | null>(null);
  const router = useRouter();

  // The open folder lives in ?folder=fld_… (view state only; it grants nothing).
  const { folders, tree } = useFolderTree(project.id, contents.folders);
  const searchParams = useSearchParams();
  const asked = searchParams.get("folder");
  const nodes = useMemo(() => flattenFolderTree(tree), [tree]);
  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.folder.id, n])), [nodes]);
  // An unknown (or deleted) folder falls back to the project's top level.
  const current = asked && nodeById.has(asked) ? asked : null;
  const currentNode = current ? nodeById.get(current) : undefined;
  const path = useMemo(() => (current ? folderPath(folders, current) : []), [folders, current]);
  const openFolder = useCallback(
    (id: string | null) => {
      const params = new URLSearchParams(searchParams.toString());
      if (id) params.set("folder", id);
      else params.delete("folder");
      const qs = params.toString();
      // A history entry without a server round trip: Back steps out again.
      window.history.pushState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
    },
    [searchParams],
  );
  // Which dialog is open for which folder.
  const [folderDialog, setFolderDialog] = useState<
    | { mode: "new" }
    | { mode: "new-inside" | "rename" | "move" | "delete"; node: FolderTreeNode<FolderDto> }
    | null
  >(null);
  const queryClient = useQueryClient();
  const invalidateFolders = useInvalidateFolders();
  // Items dragged to another folder show there at once, until the refreshed contents arrive.
  const [dropped, setDropped] = useState<Record<string, string | null>>({});
  useEffect(() => setDropped({}), [contents]);

  async function rename(next: string) {
    const prev = name;
    setName(next);
    try {
      await updateProjectClientApi(project.id, { name: next });
    } catch (err) {
      setName(prev);
      toast.error(err instanceof Error ? err.message : "Couldn't rename.");
    }
  }

  const ws = project.workspaceId;
  const via = (item: { publishedAt: string | null }) =>
    !item.publishedAt && project.publishedAt ? name : null;
  const rows: LibraryRow[] = [
    ...contents.notes.map((n) => ({
      kind: "page" as const,
      id: n.id,
      title: n.title,
      subtitle: previewFromMarkdown(n.contentMd, n.title) || "Empty note",
      // The note's first image, if it has one, as its card picture.
      thumbnailUrl: firstImageUrl(n.contentMd),
      projectId: n.projectId,
      folderId: n.folderId ?? null,
      access: accessOf(n, project),
      publishedVia: via(n),
      sharedCount: n.sharedCount,
      owner: n.creator?.name ?? null,
      createdAt: n.createdAt,
      updatedAt: n.updatedAt,
    })),
    ...contents.canvases.map((c) => ({
      kind: "canvas" as const,
      id: c.id,
      title: c.title,
      thumbnailUrl: c.thumbnailUrl,
      projectId: c.projectId,
      folderId: c.folderId ?? null,
      access: accessOf(c, project),
      publishedVia: via(c),
      sharedCount: c.sharedCount,
      owner: c.creator?.name ?? null,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    })),
    ...contents.stacks.map((p) => ({
      kind: "stack" as const,
      id: p.id,
      title: p.name,
      subtitle: p.description ?? "Note + canvas",
      thumbnailUrl: p.thumbnailUrl ?? null,
      projectId: p.projectId,
      folderId: p.folderId ?? null,
      access: accessOf(p, project),
      publishedVia: via(p),
      sharedCount: p.sharedCount ?? 0,
      owner: p.creator?.name ?? null,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    })),
    ...(contents.decks ?? []).map((d) => ({
      kind: "deck" as const,
      id: d.id,
      title: d.title,
      subtitle: `${d.slideCount} ${d.slideCount === 1 ? "slide" : "slides"}`,
      thumbnailUrl: null,
      projectId: d.projectId,
      folderId: d.folderId ?? null,
      access: accessOf(d, project),
      publishedVia: via(d),
      sharedCount: d.sharedCount,
      owner: d.creator?.name ?? null,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
    })),
    // Interactive components: the viewer's own, plus ones their makers shared by link.
    ...(contents.studio ?? []).map((it) => ({
      kind: "studio" as const,
      id: it.id,
      title: it.title,
      subtitle:
        it.status === "running"
          ? "Being made…"
          : it.status === "failed"
            ? "Couldn't be made"
            : it.sourceLabel
              ? `From ${it.sourceLabel}`
              : undefined,
      thumbnailUrl: null,
      projectId: it.projectId,
      folderId: it.folderId ?? null,
      access: it.published ? ("link" as const) : ("private" as const),
      sharedCount: 0,
      owner: it.mine ? "You" : null,
      createdAt: it.createdAt,
      updatedAt: it.updatedAt,
      kindIcon: STUDIO_KIND_ICON[it.kind],
      kindName: STUDIO_KIND_LABEL[it.kind],
      // Only its maker can move or delete one.
      noActions: !it.mine,
    })),
  ];
  // An item whose folder we don't know (e.g. not loaded yet) shows at the top level, never nowhere.
  const levelOf = (r: LibraryRow) => {
    const key = `${r.kind}:${r.id}`;
    const folderId = key in dropped ? dropped[key] : r.folderId;
    return folderId && nodeById.has(folderId) ? folderId : null;
  };
  const levelRows = rows.filter((r) => levelOf(r) === current);
  const itemsIn = new Map<string, number>();
  for (const r of rows) {
    const at = levelOf(r);
    if (at) itemsIn.set(at, (itemsIn.get(at) ?? 0) + 1);
  }
  const levelFolders: LibraryFolder[] = (currentNode ? currentNode.children : tree).map((n) => ({
    id: n.folder.id,
    name: n.folder.name,
    itemCount: itemsIn.get(n.folder.id) ?? 0,
    folderCount: n.children.length,
    updatedAt: n.folder.updatedAt,
  }));
  const canAddFolder = editable && canNestUnder(tree, current);
  const parentName = (node: FolderTreeNode<FolderDto>) =>
    (node.folder.parentId && nodeById.get(node.folder.parentId)?.folder.name) || name || "the project";
  const folderMenu = (f: LibraryFolder) => {
    const node = nodeById.get(f.id);
    if (!node) return null;
    return (
      <>
        <DropdownMenuItem onSelect={() => openFolder(f.id)}>
          <Folder className="size-4" />
          Open
        </DropdownMenuItem>
        {/* Hidden at the deepest level a folder can be. */}
        {canNestUnder(tree, f.id) ? (
          <DropdownMenuItem onSelect={() => setFolderDialog({ mode: "new-inside", node })}>
            <FolderPlus className="size-4" />
            New folder inside
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onSelect={() => setFolderDialog({ mode: "rename", node })}>
          <Pencil className="size-4" />
          Rename
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setFolderDialog({ mode: "move", node })}>
          <FolderInput className="size-4" />
          Move to folder
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => setFolderDialog({ mode: "delete", node })}
          className="text-destructive focus:text-destructive"
        >
          <Trash2 className="size-4" />
          Delete
        </DropdownMenuItem>
      </>
    );
  };
  const levelName = currentNode?.folder.name ?? (name || "Untitled project");

  // Drag and drop: items onto folders and breadcrumbs, folders into and next to folders.
  const dnd: LibraryDnd = {
    projectId: project.id,
    canDragRow: (r) => editable && !r.noActions && r.kind !== "project",
    canDragFolders: editable,
  };
  const treeFor = useCallback(() => tree, [tree]);
  async function onDrop(drag: DragData, plan: Exclude<DropPlan, { kind: "none" | "refused" }>) {
    if (plan.kind === "move-item") {
      const row = drag.payload as LibraryRow;
      if (row.kind === "project") return;
      const key = `${row.kind}:${row.id}`;
      setDropped((d) => ({ ...d, [key]: plan.folderId }));
      try {
        await moveLibraryItem(row.kind, row.id, project.id, plan.folderId);
      } catch (err) {
        setDropped(({ [key]: _, ...rest }) => rest);
        throw err;
      }
      toast.success(plan.folderId ? "Moved to folder." : "Moved to the project's top level.");
      void invalidateItemLists(queryClient);
      router.refresh();
      return;
    }
    if (drag.subject.type !== "folder") return;
    const id = drag.subject.folderId;
    const key = folderKeys.project(project.id);
    const before = queryClient.getQueryData<FolderDto[]>(key);
    // Show it at once; the server's answer replaces it.
    queryClient.setQueryData<FolderDto[]>(key, (list) => {
      if (!list) return list;
      const moved = list.map((f) => (f.id === id ? { ...f, parentId: plan.parentId, position: Number.MAX_SAFE_INTEGER } : f));
      return plan.order ? withOrder(moved, plan.parentId, plan.order) : moved;
    });
    try {
      if (plan.move) await moveFolderClientApi(id, plan.parentId);
      if (plan.order) await reorderFoldersClientApi(project.id, plan.order);
    } catch (err) {
      queryClient.setQueryData(key, before);
      throw err;
    } finally {
      void invalidateFolders();
    }
    if (plan.move) toast.success(plan.parentId ? "Moved to folder." : "Moved to the project's top level.");
  }

  const lastUpdated = rows.reduce(
    (max, r) => (r.updatedAt > max ? r.updatedAt : max),
    project.updatedAt,
  );

  return (
    <div className="flex h-full flex-col">
      <FocusHeader
        leading={leading}
        icon={Folder}
        title={
          editable ? (
            <EditableTitle
              value={name}
              onSave={rename}
              placeholder="Untitled project"
            />
          ) : (
            <span className="truncate text-sm font-medium">{name}</span>
          )
        }
      >
        {editable ? (
          <MakeDeckButton kind="project" id={project.id} title={name} workspaceId={project.workspaceId} />
        ) : null}
        <PublishedViaBadge kind="project" id={project.id} />
        {/* The IDE shows this project's tree in the sidebar and opens its items as tabs. */}
        {/* A desktop view: hidden on phones (and so in the mobile app). */}
        <Button asChild variant="ghost" size="sm" className="h-8 gap-1.5 px-2.5 max-md:hidden">
          <Link href="/ide">
            <PanelsTopLeft className="size-3.5" />
            <span className="max-lg:hidden">Open in IDE</span>
            <span className="sr-only lg:hidden">Open in IDE</span>
          </Link>
        </Button>
        <ShareDialog
          kind="project"
          id={project.id}
          title={name}
          myRole={myRole}
          initialLinkAccess={project.linkAccess}
          initialLinkRole={project.linkRole}
        />
      </FocusHeader>
      <div className="flex-1 overflow-auto">
        <FolderDnd treeFor={treeFor} onDrop={onDrop}>
        <LibraryTable
          dnd={editable ? dnd : undefined}
          workspaceId={ws}
          rows={levelRows}
          folders={levelFolders}
          onOpenFolder={openFolder}
          folderMenu={editable ? folderMenu : undefined}
          moveLabel="Move to folder"
          noun="items"
          mixedKinds
          defaultSort="name-asc"
          hideProjectColumn
          rowActions={editable}
          emptyKind="project"
          emptyMessage={
            current
              ? "This folder is empty. Add notes, canvases, stacks and decks here, or move items in."
              : "This project is empty. Add notes, canvases, stacks, decks and interactive components — they're shared and published along with the project."
          }
          createAction={
            editable ? (
              <CreateMenu
                kinds={["page", "canvas", "stack", "deck"]}
                workspaceId={ws}
                projectId={project.id}
                folderId={current}
                // Hidden at the deepest level a folder can be.
                onNewFolder={canAddFolder ? () => setFolderDialog({ mode: "new" }) : undefined}
                extra={<StudioKindSubmenu onPick={setMaking} />}
              />
            ) : undefined
          }
          header={
            <div className="flex flex-col gap-3">
              {current ? (
                <FolderBreadcrumbs
                  projectName={name}
                  path={path}
                  onOpen={openFolder}
                  dropProjectId={editable ? project.id : undefined}
                />
              ) : null}
              <div className="flex items-start gap-4">
                <span className="bg-muted grid size-12 shrink-0 place-items-center rounded-lg border">
                  <Folder className="text-foreground-strong size-5" />
                </span>
                <div className="min-w-0">
                  <h1 className="text-foreground-strong truncate text-2xl font-semibold tracking-tight">
                    {levelName}
                  </h1>
                  <p className="text-muted-foreground mt-0.5 text-sm">
                    {current ? (
                      <>
                        {levelFolders.length
                          ? `${levelFolders.length} ${levelFolders.length === 1 ? "folder" : "folders"} · `
                          : null}
                        {levelRows.length} {levelRows.length === 1 ? "item" : "items"}
                      </>
                    ) : (
                      <>
                        {rows.length} {rows.length === 1 ? "item" : "items"} · Updated{" "}
                        {formatDate(lastUpdated)}
                        {project.publishedAt ? " · Published to the web" : ""}
                      </>
                    )}
                  </p>
                </div>
              </div>
            </div>
          }
        />
        </FolderDnd>
      </div>
      {editable ? (
        <NewItemDialog
          workspaceId={ws}
          open={making !== null}
          onOpenChange={(o) => !o && setMaking(null)}
          initialKind={making ?? undefined}
          initialProjectId={project.id}
          initialFolderId={current}
        />
      ) : null}
      {editable ? (
        <NewFolderDialog
          open={folderDialog?.mode === "new"}
          onOpenChange={(o) => !o && setFolderDialog(null)}
          projectId={project.id}
          parentId={current}
          parentName={currentNode?.folder.name}
        />
      ) : null}
      {editable && folderDialog?.mode === "new-inside" ? (
        <NewFolderDialog
          open
          onOpenChange={(o) => !o && setFolderDialog(null)}
          projectId={project.id}
          parentId={folderDialog.node.folder.id}
          parentName={folderDialog.node.folder.name}
        />
      ) : null}
      {editable && folderDialog && folderDialog.mode !== "new" && folderDialog.mode !== "new-inside" ? (
        folderDialog.mode === "rename" ? (
          <RenameFolderDialog
            open
            onOpenChange={(o) => !o && setFolderDialog(null)}
            folder={folderDialog.node.folder}
          />
        ) : folderDialog.mode === "move" ? (
          <MoveFolderDialog
            open
            onOpenChange={(o) => !o && setFolderDialog(null)}
            folder={folderDialog.node.folder}
            tree={tree}
            projectName={name}
          />
        ) : (
          <DeleteFolderDialog
            open
            onOpenChange={(o) => !o && setFolderDialog(null)}
            folder={folderDialog.node.folder}
            parentName={parentName(folderDialog.node)}
            // Its items moved up a level: reload the project's contents.
            onDeleted={() => router.refresh()}
          />
        )
      ) : null}
    </div>
  );
}

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
