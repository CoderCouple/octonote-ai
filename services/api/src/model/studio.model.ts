import type { StudioItemSummary, StudioKind, StudioSourceType, StudioStatus } from "@octonote/shared";
import type { StudioItemRow } from "../db/schemas/studio";

/** A studio item as a list row (the Studio list, or a project's contents). */
export function toStudioSummary(row: StudioItemRow): StudioItemSummary {
  return {
    id: row.id,
    title: row.title,
    kind: row.kind as StudioKind,
    status: row.status as StudioStatus,
    sourceType: row.sourceType as StudioSourceType,
    sourceLabel: row.sourceLabel,
    projectId: row.projectId,
    folderId: row.folderId,
    published: !!row.publishedAt,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
