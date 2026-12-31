import type { Role } from "../../../common/permissions.service";
import type { Canvas } from "../../../model/canvas.model";
import { sharingToDto, type SharingDto } from "./sharing.response";

export interface CanvasDto extends SharingDto {
  id: string;
  workspaceId: string;
  stackId: string | null;
  projectId: string | null;
  folderId: string | null;
  title: string;
  document: unknown;
  thumbnailUrl: string | null;
  settings: Record<string, unknown>;
  revision: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

/** Also feeds the notes `/canvas` picker, which includes stack canvases. */
export interface CanvasSummaryDto {
  id: string;
  title: string;
  stackId: string | null;
  stackName: string | null;
  projectId: string | null;
  folderId: string | null;
  thumbnailUrl: string | null;
  createdAt: string;
  updatedAt: string;
  creator: { id: string; name: string; email: string } | null;
  linkAccess: "restricted" | "anyone_with_link";
  publishedAt: string | null;
  sharedCount: number;
}

export function canvasToDto(canvas: Canvas, myRole?: Role): CanvasDto {
  return {
    id: canvas.id,
    workspaceId: canvas.workspaceId,
    stackId: canvas.stackId,
    projectId: canvas.projectId,
    folderId: canvas.folderId,
    title: canvas.title,
    document: canvas.document,
    thumbnailUrl: canvas.thumbnailUrl,
    settings: canvas.settings,
    revision: canvas.revision,
    ...sharingToDto(canvas, myRole),
    createdAt: canvas.createdAt.toISOString(),
    updatedAt: canvas.updatedAt.toISOString(),
    deletedAt: canvas.deletedAt ? canvas.deletedAt.toISOString() : null,
  };
}
