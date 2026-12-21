import type { ProjectStudioItem } from "@octonote/shared";
import type { DeckSummaryDto } from "./deck.response";
import type { Role } from "../../../common/permissions.service";
import type { Project } from "../../../model/project.model";
import type { CanvasSummaryDto } from "./canvas.response";
import type { PageSummaryDto } from "./page.response";
import type { StackDto } from "./stack.response";
import { sharingToDto, type SharingDto } from "./sharing.response";
import type { FolderDto } from "./folder.response";

export interface ProjectDto extends SharingDto {
  id: string;
  workspaceId: string;
  createdByUserId: string;
  name: string;
  icon: string | null;
  createdAt: string;
  updatedAt: string;
  sharedCount?: number;
  /** Live items inside, by kind (list endpoint only). */
  counts?: { notes: number; canvases: number; stacks: number; decks: number; studio: number; folders: number };
}

export interface ProjectContentsDto {
  project: ProjectDto;
  notes: PageSummaryDto[];
  canvases: CanvasSummaryDto[];
  stacks: StackDto[];
  decks: DeckSummaryDto[];
  /** Interactive components (studio items) in it that the viewer can see: their own and published ones. */
  studio: ProjectStudioItem[];
  /** Its folders, flat (parent, then position); build the tree with buildFolderTree. */
  folders: FolderDto[];
}

export function projectToDto(project: Project, myRole?: Role): ProjectDto {
  return {
    id: project.id,
    workspaceId: project.workspaceId,
    createdByUserId: project.createdByUserId,
    name: project.name,
    icon: project.icon,
    ...sharingToDto(project, myRole),
    createdAt: project.createdAt.toISOString(),
    updatedAt: project.updatedAt.toISOString(),
    ...(project.sharedCount !== undefined ? { sharedCount: project.sharedCount } : {}),
    ...(project.counts ? { counts: project.counts } : {}),
  };
}
