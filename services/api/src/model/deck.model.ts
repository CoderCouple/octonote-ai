import type { decks } from "../db/schemas/decks";
import { pickSharing, type SharingState } from "./sharing.model";

export interface DeckSourceRef {
  kind: "page" | "stack" | "project";
  id: string;
  split: "heading" | "divider";
}

export interface Deck extends SharingState {
  id: string;
  workspaceId: string;
  projectId: string | null;
  /** The folder of its project it sits in (null at the top level). */
  folderId: string | null;
  createdByUserId: string;
  title: string;
  /** A @octonote/slides deck, repaired on save (see DecksService). */
  document: unknown;
  source: DeckSourceRef | null;
  /** +1 on every document change. */
  revision: number;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export function toDeck(row: typeof decks.$inferSelect): Deck {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    projectId: row.projectId,
    folderId: row.folderId,
    createdByUserId: row.createdByUserId,
    title: row.title,
    document: row.document,
    source: row.source ?? null,
    revision: row.revision,
    ...pickSharing(row),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt,
  };
}
