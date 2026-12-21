/**
 * Create / move / delete across the four resource kinds, so list views and
 * menus don't switch on kind themselves.
 */
import {
  createCanvasClientApi,
  deleteCanvasClientApi,
  moveCanvasClientApi,
} from "@/features/canvas";
import {
  createProjectClientApi,
  deleteProjectClientApi,
} from "@/features/projects/api/projects-client-api";
import {
  createNoteClientApi,
  deleteNoteClientApi,
  moveNoteClientApi,
} from "@/features/notes";
import {
  archiveStackClientApi,
  createStackClientApi,
  moveStackClientApi,
} from "@/features/stacks";
import { createDeckClientApi, deleteDeckClientApi, moveDeckClientApi } from "@/features/decks";
import { RESOURCE_PATH, type ResourceKind } from "@/features/sharing";
import { moveStudioItemClientApi } from "@/features/studio/api";

/** Creates an "Untitled …" resource and returns the path to open it at. */
export async function createResource(
  kind: ResourceKind,
  workspaceId: string,
  projectId?: string,
  /** A folder of that project; left out, the item goes to the project's top level. */
  folderId?: string | null,
): Promise<string> {
  const placement = projectId ? { projectId, ...(folderId ? { folderId } : {}) } : {};
  switch (kind) {
    case "page": {
      const n = await createNoteClientApi(workspaceId, {
        title: "Untitled",
        ...placement,
      });
      return RESOURCE_PATH.page(n.id);
    }
    case "canvas": {
      const c = await createCanvasClientApi(workspaceId, {
        title: "Untitled canvas",
        ...placement,
      });
      return RESOURCE_PATH.canvas(c.id);
    }
    case "stack": {
      const p = await createStackClientApi(workspaceId, {
        name: "Untitled stack",
        ...placement,
      });
      return RESOURCE_PATH.stack(p.id);
    }
    case "project": {
      const nb = await createProjectClientApi(workspaceId, {
        name: "Untitled project",
      });
      return RESOURCE_PATH.project(nb.id);
    }
    case "deck": {
      const d = await createDeckClientApi(workspaceId, {
        title: "Untitled deck",
        ...placement,
      });
      return RESOURCE_PATH.deck(d.id);
    }
  }
}

export async function deleteResource(
  kind: ResourceKind,
  id: string,
): Promise<void> {
  switch (kind) {
    case "page":
      await deleteNoteClientApi(id);
      return;
    case "canvas":
      await deleteCanvasClientApi(id);
      return;
    case "stack":
      await archiveStackClientApi(id);
      return;
    case "project":
      await deleteProjectClientApi(id);
      return;
    case "deck":
      await deleteDeckClientApi(id);
      return;
  }
}

export async function moveResource(
  kind: Exclude<ResourceKind, "project">,
  id: string,
  projectId: string | null,
  /** A folder of that project, null for its top level; left out, see `placement`. */
  folderId?: string | null,
): Promise<void> {
  if (kind === "page") await moveNoteClientApi(id, projectId, folderId);
  else if (kind === "canvas") await moveCanvasClientApi(id, projectId, folderId);
  else if (kind === "deck") await moveDeckClientApi(id, projectId, folderId);
  else await moveStackClientApi(id, projectId, folderId);
}

/** Moves anything a project holds (an interactive component too) to a project and/or one of its folders. */
export async function moveLibraryItem(
  kind: Exclude<ResourceKind, "project"> | "studio",
  id: string,
  projectId: string | null,
  folderId: string | null,
): Promise<void> {
  if (kind === "studio") await moveStudioItemClientApi(id, projectId, folderId);
  else await moveResource(kind, id, projectId, folderId);
}
