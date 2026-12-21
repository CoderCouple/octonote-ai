import {
  accessOf,
  CreateButton,
  LibraryTable,
  projectLookup,
} from "@/features/library";
import { listNotesApi } from "@/features/notes/api/notes-api";
import { listProjectsApi } from "@/features/projects/api/projects-api";
import { firstImageUrl, previewFromMarkdown } from "@octonote/shared";
import { activeWorkspaceId } from "../../_lib";

export default async function NotesPage() {
  const workspaceId = await activeWorkspaceId();
  if (!workspaceId) return null;
  const [notes, projects] = await Promise.all([
    listNotesApi(workspaceId),
    listProjectsApi(workspaceId),
  ]);
  const lookup = projectLookup(projects);
  return (
    <LibraryTable
      workspaceId={workspaceId}
      noun="notes"
      createAction={<CreateButton kind="page" workspaceId={workspaceId} />}
      emptyKind="page"
      emptyMessage="No notes yet. Create one to start writing."
      rows={notes.map((n) => {
        const { project, projectName, publishedVia } = lookup(
          n.projectId,
          n,
        );
        return {
          kind: "page",
          id: n.id,
          title: n.title,
          subtitle: previewFromMarkdown(n.contentMd, n.title) || "Empty note",
          // The note's first image, if it has one, as its card picture.
          thumbnailUrl: firstImageUrl(n.contentMd),
          projectId: n.projectId,
          projectName,
          access: accessOf(n, project),
          publishedVia,
          sharedCount: n.sharedCount,
          owner: n.creator?.name ?? null,
          createdAt: n.createdAt,
          updatedAt: n.updatedAt,
        };
      })}
    />
  );
}
