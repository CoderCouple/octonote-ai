import type { projects } from "../db/schemas/projects";
import { pickSharing, type SharingState } from "./sharing.model";

export interface Project extends SharingState {
  id: string;
  workspaceId: string;
  createdByUserId: string;
  name: string;
  icon: string | null;
  createdAt: Date;
  updatedAt: Date;
  /** Live per-person grants; list endpoints only. */
  sharedCount?: number;
  /** Live items inside, by kind; list endpoints only. */
  counts?: { notes: number; canvases: number; stacks: number; decks: number; studio: number; folders: number };
}

export function toProject(
  row: typeof projects.$inferSelect & {
    sharedCount?: number;
    noteCount?: number;
    canvasCount?: number;
    stackCount?: number;
    deckCount?: number;
    studioCount?: number;
    folderCount?: number;
  },
): Project {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    createdByUserId: row.createdByUserId,
    name: row.name,
    icon: row.icon,
    ...pickSharing(row),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...(row.sharedCount !== undefined ? { sharedCount: Number(row.sharedCount) } : {}),
    ...(row.noteCount !== undefined
      ? {
          counts: {
            notes: Number(row.noteCount),
            canvases: Number(row.canvasCount ?? 0),
            stacks: Number(row.stackCount ?? 0),
            decks: Number(row.deckCount ?? 0),
            studio: Number(row.studioCount ?? 0),
            folders: Number(row.folderCount ?? 0),
          },
        }
      : {}),
  };
}
