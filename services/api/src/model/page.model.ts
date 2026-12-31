import type { pages } from "../db/schemas/pages";
import { pickSharing, type SharingState } from "./sharing.model";

export interface Page extends SharingState {
  id: string;
  workspaceId: string;
  /** Set when the note belongs to a stack; then projectId is null. */
  stackId: string | null;
  projectId: string | null;
  /** The folder of its project it sits in (null at the top level). */
  folderId: string | null;
  createdByUserId: string;
  title: string;
  document: unknown;
  contentMd: string;
  settings: Record<string, unknown>;
  /** +1 on every content change. */
  revision: number;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export function toPage(row: typeof pages.$inferSelect): Page {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    stackId: row.stackId,
    projectId: row.projectId,
    folderId: row.folderId,
    createdByUserId: row.createdByUserId,
    title: row.title,
    document: row.document,
    contentMd: row.contentMd,
    settings: (row.settings as Record<string, unknown>) ?? {},
    revision: row.revision,
    ...pickSharing(row),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt,
  };
}
