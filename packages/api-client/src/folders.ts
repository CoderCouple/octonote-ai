/**
 * Folders inside projects (typed calls on top of an ApiClient). Folders only
 * organise a project's items; they have no sharing or link of their own.
 * Lists are flat (parent, then position): build the tree with
 * `buildFolderTree` from @octonote/shared.
 */
import type { ApiClient } from "./client";

export interface FolderDto {
  id: string;
  workspaceId: string;
  projectId: string;
  /** null at the project's top level. */
  parentId: string | null;
  name: string;
  /** Order among its siblings (lowest first). */
  position: number;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
}

/** Where an item goes in a project: `folderId` null is the project's top level. */
export interface ItemPlacement {
  projectId: string | null;
  /**
   * Left out: a move to another project (or out of one) lands at the top
   * level, and a move within the same project keeps the item's folder.
   */
  folderId?: string | null;
}

/** The item kinds that move with POST /<kind>/:id/move. */
export type MovableKind = "pages" | "canvases" | "stacks" | "decks" | "studio";

const enc = encodeURIComponent;

export function listProjectFolders(api: ApiClient, projectId: string): Promise<FolderDto[]> {
  return api.get(`/projects/${enc(projectId)}/folders`);
}

/** Every folder in the workspace (members only), e.g. for a side-menu tree. */
export function listWorkspaceFolders(api: ApiClient, workspaceId: string): Promise<FolderDto[]> {
  return api.get(`/workspaces/${enc(workspaceId)}/folders`);
}

export function createFolder(
  api: ApiClient,
  projectId: string,
  input: { name: string; parentId?: string | null },
): Promise<FolderDto> {
  return api.post(`/projects/${enc(projectId)}/folders`, input);
}

export function renameFolder(api: ApiClient, folderId: string, name: string): Promise<FolderDto> {
  return api.patch(`/folders/${enc(folderId)}`, { name });
}

/** Under another folder of the same project, or to its top level with null. */
export function moveFolder(api: ApiClient, folderId: string, parentId: string | null): Promise<FolderDto> {
  return api.post(`/folders/${enc(folderId)}/move`, { parentId });
}

/** These folders get positions 0, 1, 2… in this order. Returns the project's folders. */
export function reorderFolders(api: ApiClient, projectId: string, ids: string[]): Promise<FolderDto[]> {
  return api.post(`/projects/${enc(projectId)}/folders/reorder`, { ids });
}

/** Its items and sub-folders move up a level; nothing inside is deleted. */
export async function deleteFolder(api: ApiClient, folderId: string): Promise<void> {
  await api.delete(`/folders/${enc(folderId)}`);
}

/** Moves a note, canvas, stack, deck or studio item to a project and/or one of its folders. */
export function moveItem<T = unknown>(api: ApiClient, kind: MovableKind, id: string, to: ItemPlacement): Promise<T> {
  return api.post(`/${kind}/${enc(id)}/move`, to);
}
