import {
  createFolder,
  deleteFolder,
  listProjectFolders,
  listWorkspaceFolders,
  moveFolder,
  renameFolder,
  reorderFolders,
} from "@octonote/api-client";
import { clientApi } from "@/lib/api/client-fetch";

export function listProjectFoldersClientApi(projectId: string) {
  return listProjectFolders(clientApi, projectId);
}

/** Every folder in the workspace (members only): the side menu's tree. */
export function listWorkspaceFoldersClientApi(workspaceId: string) {
  return listWorkspaceFolders(clientApi, workspaceId);
}

export function createFolderClientApi(projectId: string, name: string, parentId: string | null) {
  return createFolder(clientApi, projectId, { name, parentId });
}

export function renameFolderClientApi(folderId: string, name: string) {
  return renameFolder(clientApi, folderId, name);
}

/** Under another folder of the same project, or to its top level with null. */
export function moveFolderClientApi(folderId: string, parentId: string | null) {
  return moveFolder(clientApi, folderId, parentId);
}

/** These folders (siblings) get positions 0, 1, 2… in this order. Returns the project's folders. */
export function reorderFoldersClientApi(projectId: string, ids: string[]) {
  return reorderFolders(clientApi, projectId, ids);
}

/** Its items and sub-folders move up a level; nothing inside is deleted. */
export function deleteFolderClientApi(folderId: string) {
  return deleteFolder(clientApi, folderId);
}
