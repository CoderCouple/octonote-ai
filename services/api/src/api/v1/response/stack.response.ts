import type { Role } from "../../../common/permissions.service";
import type { CreatorSummary, Stack } from "../../../model/stack.model";
import { sharingToDto, type SharingDto } from "./sharing.response";

export interface CreatorDto {
  id: string;
  name: string;
  email: string;
}

export interface StackDto extends SharingDto {
  id: string;
  workspaceId: string;
  projectId: string | null;
  folderId: string | null;
  createdByUserId: string;
  name: string;
  description: string | null;
  icon: string | null;
  settings: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  hasNote?: boolean;
  hasCanvas?: boolean;
  /** The stack canvas's thumbnail (list endpoints only). */
  thumbnailUrl?: string | null;
  creator?: CreatorDto | null;
  sharedCount?: number;
}

export function stackToDto(stack: Stack, myRole?: Role): StackDto {
  return {
    id: stack.id,
    workspaceId: stack.workspaceId,
    projectId: stack.projectId,
    folderId: stack.folderId,
    createdByUserId: stack.createdByUserId,
    name: stack.name,
    description: stack.description,
    icon: stack.icon,
    settings: stack.settings,
    ...sharingToDto(stack, myRole),
    createdAt: stack.createdAt.toISOString(),
    updatedAt: stack.updatedAt.toISOString(),
    archivedAt: stack.archivedAt ? stack.archivedAt.toISOString() : null,
    ...(stack.hasNote !== undefined ? { hasNote: stack.hasNote } : {}),
    ...(stack.hasCanvas !== undefined ? { hasCanvas: stack.hasCanvas } : {}),
    ...(stack.thumbnailUrl !== undefined ? { thumbnailUrl: stack.thumbnailUrl } : {}),
    ...(stack.creator !== undefined ? { creator: stack.creator as CreatorDto | null } : {}),
    ...(stack.sharedCount !== undefined ? { sharedCount: stack.sharedCount } : {}),
  };
}

export function creatorToDto(c: CreatorSummary): CreatorDto {
  return { id: c.id, name: c.name, email: c.email };
}
