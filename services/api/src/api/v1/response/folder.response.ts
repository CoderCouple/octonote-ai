import type { Folder } from "../../../model/folder.model";

export interface FolderDto {
  id: string;
  workspaceId: string;
  projectId: string;
  parentId: string | null;
  name: string;
  position: number;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
}

export function folderToDto(folder: Folder): FolderDto {
  return {
    id: folder.id,
    workspaceId: folder.workspaceId,
    projectId: folder.projectId,
    parentId: folder.parentId,
    name: folder.name,
    position: folder.position,
    createdByUserId: folder.createdByUserId,
    createdAt: folder.createdAt.toISOString(),
    updatedAt: folder.updatedAt.toISOString(),
  };
}
