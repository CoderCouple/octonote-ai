import type { Page, PageCreate, PageUpdate } from "@octonote/shared";

export type { Page, PageCreate, PageUpdate };

/** Row from `GET /workspaces/:id/pages` (standalone notes). */
export interface NoteSummary {
  id: string;
  title: string;
  projectId: string | null;
  /** The folder of its project it sits in; null at the top level. Older API versions don't send it. */
  folderId?: string | null;
  contentMd: string;
  createdAt: string;
  updatedAt: string;
  creator: { id: string; name: string; email: string } | null;
  linkAccess: "restricted" | "anyone_with_link";
  publishedAt: string | null;
  /** Live per-person grants ("people with access"). */
  sharedCount: number;
}
