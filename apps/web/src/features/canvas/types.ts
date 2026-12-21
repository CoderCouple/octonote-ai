import type { Canvas, CanvasCreate, CanvasUpdate } from "@octonote/shared";

export type { Canvas, CanvasCreate, CanvasUpdate };

/** Row from `GET /workspaces/:id/canvases` (and `/pickable`, which adds stack canvases). */
export interface CanvasSummary {
  id: string;
  title: string;
  stackId: string | null;
  stackName: string | null;
  projectId: string | null;
  /** The folder of its project it sits in; null at the top level. Older API versions don't send it. */
  folderId?: string | null;
  thumbnailUrl: string | null;
  createdAt: string;
  updatedAt: string;
  creator: { id: string; name: string; email: string } | null;
  linkAccess: "restricted" | "anyone_with_link";
  publishedAt: string | null;
  /** Live per-person grants ("people with access"). */
  sharedCount: number;
}

/** `GET /canvases/:id/summary` — what the notes canvas-reference block renders. */
export interface CanvasReferenceSummary {
  id: string;
  title: string;
  thumbnailUrl: string | null;
  stackId: string | null;
}
