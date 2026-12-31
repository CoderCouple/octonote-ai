import type { Role } from "../../../common/permissions.service";
import type { Page } from "../../../model/page.model";
import { sharingToDto, type SharingDto } from "./sharing.response";

export interface PageDto extends SharingDto {
  id: string;
  workspaceId: string;
  stackId: string | null;
  projectId: string | null;
  folderId: string | null;
  title: string;
  document: unknown;
  contentMd: string;
  settings: Record<string, unknown>;
  revision: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface PageSummaryDto {
  id: string;
  title: string;
  projectId: string | null;
  folderId: string | null;
  contentMd: string;
  updatedAt: string;
  createdAt: string;
  creator: { id: string; name: string; email: string } | null;
  linkAccess: "restricted" | "anyone_with_link";
  publishedAt: string | null;
  sharedCount: number;
}

export function pageToDto(page: Page, myRole?: Role): PageDto {
  return {
    id: page.id,
    workspaceId: page.workspaceId,
    stackId: page.stackId,
    projectId: page.projectId,
    folderId: page.folderId,
    title: page.title,
    document: page.document,
    contentMd: page.contentMd,
    settings: page.settings,
    revision: page.revision,
    ...sharingToDto(page, myRole),
    createdAt: page.createdAt.toISOString(),
    updatedAt: page.updatedAt.toISOString(),
    deletedAt: page.deletedAt ? page.deletedAt.toISOString() : null,
  };
}
