import type { FolderRow } from "../db/schemas/folders";

/** A folder inside a project. No sharing state: items follow the project. */
export interface Folder {
  id: string;
  workspaceId: string;
  projectId: string;
  /** The folder it sits in; null at the project's top level. */
  parentId: string | null;
  name: string;
  /** Order among its siblings (lowest first). */
  position: number;
  createdByUserId: string;
  createdAt: Date;
  updatedAt: Date;
}

export function toFolder(row: FolderRow): Folder {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    projectId: row.projectId,
    parentId: row.parentId,
    name: row.name,
    position: row.position,
    createdByUserId: row.createdByUserId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
