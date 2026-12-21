import {
  accessOf,
  CreateButton,
  LibraryTable,
  projectLookup,
} from "@/features/library";
import { listProjectsApi } from "@/features/projects/api/projects-api";
import { listStacksApi } from "@/features/stacks/api/stacks-api";
import { activeWorkspaceId } from "../../_lib";

export default async function StacksPage() {
  const workspaceId = await activeWorkspaceId();
  if (!workspaceId) return null;
  const [stacks, projects] = await Promise.all([
    listStacksApi(workspaceId),
    listProjectsApi(workspaceId),
  ]);
  const lookup = projectLookup(projects);
  return (
    <LibraryTable
      workspaceId={workspaceId}
      noun="stacks"
      createAction={<CreateButton kind="stack" workspaceId={workspaceId} />}
      emptyKind="stack"
      emptyMessage="No stacks yet. A stack pairs one note with one canvas, side by side."
      rows={stacks.map((p) => {
        const { project, projectName, publishedVia } = lookup(
          p.projectId,
          p,
        );
        return {
          kind: "stack",
          id: p.id,
          title: p.name,
          subtitle: p.description ?? "Note + canvas",
          thumbnailUrl: p.thumbnailUrl ?? null,
          projectId: p.projectId,
          projectName,
          access: accessOf(p, project),
          publishedVia,
          sharedCount: p.sharedCount ?? 0,
          owner: p.creator?.name ?? null,
          createdAt: p.createdAt,
          updatedAt: p.updatedAt,
        };
      })}
    />
  );
}
