"use client";

import { STUDIO_KIND_LABEL, type StudioKind } from "@octonote/shared";
import { Folder } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EditableTitle } from "@/components/editable-title";
import { MakeDeckButton } from "@/features/decks";
import { FocusHeader } from "@/components/focus-header";
import {
  accessOf,
  CreateMenu,
  LibraryTable,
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
        <LibraryTable
          workspaceId={ws}
          rows={rows}
          noun="items"
          mixedKinds
          defaultSort="name-asc"
          hideProjectColumn
          rowActions={editable}
          emptyKind="project"
          emptyMessage="This project is empty. Add notes, canvases, stacks, decks and interactive components — they're shared and published along with the project."
          createAction={
            editable ? (
              <CreateMenu
                kinds={["page", "canvas", "stack", "deck"]}
                workspaceId={ws}
                projectId={project.id}
                extra={<StudioKindSubmenu onPick={setMaking} />}
              />
            ) : undefined
          }
          header={
            <div className="flex items-start gap-4">
              <span className="bg-muted grid size-12 shrink-0 place-items-center rounded-lg border">
                <Folder className="text-foreground-strong size-5" />
              </span>
              <div className="min-w-0">
                <h1 className="text-foreground-strong truncate text-2xl font-semibold tracking-tight">
                  {name || "Untitled project"}
                </h1>
                <p className="text-muted-foreground mt-0.5 text-sm">
                  {rows.length} {rows.length === 1 ? "item" : "items"} · Updated{" "}
                  {formatDate(lastUpdated)}
                  {project.publishedAt ? " · Published to the web" : ""}
                </p>
              </div>
            </div>
          }
        />
      </div>
      {editable ? (
        <NewItemDialog
          workspaceId={ws}
          open={making !== null}
          onOpenChange={(o) => !o && setMaking(null)}
          initialKind={making ?? undefined}
          initialProjectId={project.id}
        />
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
