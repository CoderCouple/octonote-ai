import { accessOf, CreateButton, LibraryTable } from "@/features/library";
import { listProjectsApi } from "@/features/projects/api/projects-api";
import { getMeApi } from "@/features/workspaces/api/workspaces-api";
import { activeWorkspaceId } from "../../_lib";

export default async function StacksPage() {
  const workspaceId = await activeWorkspaceId();
  if (!workspaceId) return null;
  const [projects, me] = await Promise.all([
    listProjectsApi(workspaceId),
    getMeApi(),
  ]);
  return (
    <LibraryTable
      workspaceId={workspaceId}
      noun="projects"
      hideProjectColumn
      createAction={<CreateButton kind="project" workspaceId={workspaceId} />}
      emptyKind="project"
      emptyMessage="No projects yet. Use them to group notes, canvases and stacks — and share or publish them together."
      rows={projects.map((n) => ({
        kind: "project",
        id: n.id,
        title: n.name,
        subtitle: n.counts ? contentsLabel(n.counts) : undefined,
        access: accessOf(n),
        sharedCount: n.sharedCount ?? 0,
        owner: n.createdByUserId === me.user.id ? me.user.name : null,
        createdAt: n.createdAt,
        updatedAt: n.updatedAt,
      }))}
    />
  );
}

/** "3 notes · 1 canvas · 2 stacks" — what a project holds. */
function contentsLabel(c: {
  notes: number;
  canvases: number;
  stacks: number;
  decks?: number;
}) {
  const part = (n: number, one: string, many: string) =>
    n ? `${n} ${n === 1 ? one : many}` : null;
  return (
    [
      part(c.notes, "note", "notes"),
      part(c.canvases, "canvas", "canvases"),
      part(c.stacks, "stack", "stacks"),
      part(c.decks ?? 0, "deck", "decks"),
    ]
      .filter(Boolean)
      .join(" · ") || "Empty"
  );
}
