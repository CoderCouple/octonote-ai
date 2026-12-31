import type { canvases } from "../db/schemas/canvases";
import { toOctodrawDocument, type OctodrawDocument } from "@octonote/content/server";
import { pickSharing, type SharingState } from "./sharing.model";

export interface Canvas extends SharingState {
  id: string;
  workspaceId: string;
  /** Set when the canvas belongs to a stack; then projectId is null. */
  stackId: string | null;
  projectId: string | null;
  /** The folder of its project it sits in (null at the top level). */
  folderId: string | null;
  createdByUserId: string;
  title: string;
  /** An octodraw document (`{ version: 1, items }`). */
  document: OctodrawDocument;
  thumbnailUrl: string | null;
  settings: Record<string, unknown>;
  /** +1 on every document change. */
  revision: number;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export function toCanvas(row: typeof canvases.$inferSelect): Canvas {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    stackId: row.stackId,
    projectId: row.projectId,
    folderId: row.folderId,
    createdByUserId: row.createdByUserId,
    title: row.title,
    document: toOctodrawDocument(row.document),
    thumbnailUrl: row.thumbnailUrl,
    settings: (row.settings as Record<string, unknown>) ?? {},
    revision: row.revision,
    ...pickSharing(row),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt,
  };
}
