import type { ItemPlacement } from "@octonote/api-client";

/**
 * The body of POST /<kind>/:id/move. `folderId` left out keeps the item's
 * folder on a move within its project (and lands at the top level of a new
 * one); null puts it at the project's top level.
 */
export function placement(projectId: string | null, folderId?: string | null): ItemPlacement {
  return folderId === undefined ? { projectId } : { projectId, folderId };
}
