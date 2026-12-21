import { listDecksApi } from "@/features/decks/api/decks-api";
import { accessOf, CreateButton, LibraryTable, projectLookup } from "@/features/library";
import { listProjectsApi } from "@/features/projects/api/projects-api";
import { activeWorkspaceId } from "../../_lib";

export default async function DecksPage() {
  const workspaceId = await activeWorkspaceId();
  if (!workspaceId) return null;
  const [decks, projects] = await Promise.all([listDecksApi(workspaceId), listProjectsApi(workspaceId)]);
  const lookup = projectLookup(projects);
  return (
    <LibraryTable
      workspaceId={workspaceId}
      noun="decks"
      createAction={<CreateButton kind="deck" workspaceId={workspaceId} />}
      emptyKind="deck"
      emptyMessage="No decks yet. Create one, or open a note, stack or project and choose Make deck."
      rows={decks.map((d) => {
        const { project, projectName, publishedVia } = lookup(d.projectId, d);
        return {
          kind: "deck",
          id: d.id,
          title: d.title,
          thumbnailUrl: null,
          projectId: d.projectId,
          projectName,
          access: accessOf(d, project),
          publishedVia,
          sharedCount: d.sharedCount,
          owner: d.creator?.name ?? null,
          createdAt: d.createdAt,
          updatedAt: d.updatedAt,
        };
      })}
    />
  );
}
