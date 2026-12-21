import type { FolderDto } from "@octonote/api-client";
import type { Project, ProjectCreate, ProjectStudioItem, ProjectUpdate } from "@octonote/shared";
import type { CanvasSummary } from "@/features/canvas";
import type { DeckSummary } from "@/features/decks";
import type { NoteSummary } from "@/features/notes";
import type { Stack } from "@/features/stacks";

export type { Project, ProjectCreate, ProjectUpdate };

export interface ProjectContents {
  project: Project;
  notes: NoteSummary[];
  canvases: CanvasSummary[];
  stacks: Stack[];
  /** Older API versions don't send it. */
  decks?: DeckSummary[];
  /** Interactive components in the project: the viewer's own plus published ones. Older API versions don't send it. */
  studio?: ProjectStudioItem[];
  /** Its folders, flat (build the tree with buildFolderTree). Older API versions don't send it. */
  folders?: FolderDto[];
}
