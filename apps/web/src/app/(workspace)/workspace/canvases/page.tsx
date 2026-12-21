import { listCanvasesApi } from "@/features/canvas/api/canvases-api";
import {
  accessOf,
  CreateButton,
  LibraryTable,
  projectLookup,
} from "@/features/library";
import { listProjectsApi } from "@/features/projects/api/projects-api";
import { activeWorkspaceId } from "../../_lib";

export default async function CanvasesPage() {
  const workspaceId = await activeWorkspaceId();
  if (!workspaceId) return null;
  const [canvases, projects] = await Promise.all([
    listCanvasesApi(workspaceId),
    listProjectsApi(workspaceId),
  ]);
  const lookup = projectLookup(projects);
  return (
    <LibraryTable
      workspaceId={workspaceId}
      noun="canvases"
      createAction={<CreateButton kind="canvas" workspaceId={workspaceId} />}
      emptyKind="canvas"
      emptyMessage="No canvases yet. Create one to start drawing."
      rows={canvases.map((c) => {
        const { project, projectName, publishedVia } = lookup(
          c.projectId,
          c,
        );
        return {
          kind: "canvas",
          id: c.id,
          title: c.title,
          thumbnailUrl: c.thumbnailUrl,
          projectId: c.projectId,
          projectName,
          access: accessOf(c, project),
          publishedVia,
          sharedCount: c.sharedCount,
          owner: c.creator?.name ?? null,
          createdAt: c.createdAt,
          updatedAt: c.updatedAt,
        };
      })}
    />
  );
}
