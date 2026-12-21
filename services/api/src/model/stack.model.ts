import type { stacks } from "../db/schemas/stacks";
import { pickSharing, type SharingState } from "./sharing.model";

export interface CreatorSummary {
  id: string;
  name: string;
  email: string;
}

export interface Stack extends SharingState {
  id: string;
  workspaceId: string;
  projectId: string | null;
  /** The folder of its project it sits in (null at the top level). */
  folderId: string | null;
  createdByUserId: string;
  name: string;
  description: string | null;
  icon: string | null;
  settings: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
  archivedAt: Date | null;
  /** List-endpoint enrichment; undefined on single-stack fetches. */
  hasNote?: boolean;
  hasCanvas?: boolean;
  /** The stack canvas's thumbnail; list endpoints only. */
  thumbnailUrl?: string | null;
  creator?: CreatorSummary | null;
  /** Live per-person grants; list endpoints only. */
  sharedCount?: number;
}

export function toStack(
  row: typeof stacks.$inferSelect & {
    hasNote?: boolean;
    hasCanvas?: boolean;
    thumbnailUrl?: string | null;
    creator?: CreatorSummary | null;
    sharedCount?: number;
  },
): Stack {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    projectId: row.projectId,
    folderId: row.folderId,
    createdByUserId: row.createdByUserId,
    name: row.name,
    description: row.description,
    icon: row.icon,
    settings: (row.settings as Record<string, unknown>) ?? {},
    ...pickSharing(row),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    archivedAt: row.archivedAt,
    ...(row.hasNote !== undefined ? { hasNote: row.hasNote } : {}),
    ...(row.hasCanvas !== undefined ? { hasCanvas: row.hasCanvas } : {}),
    ...(row.thumbnailUrl !== undefined ? { thumbnailUrl: row.thumbnailUrl } : {}),
    ...(row.creator !== undefined ? { creator: row.creator } : {}),
    ...(row.sharedCount !== undefined ? { sharedCount: Number(row.sharedCount) } : {}),
  };
}
