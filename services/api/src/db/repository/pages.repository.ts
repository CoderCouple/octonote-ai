import { Inject, Injectable } from "@nestjs/common";
import { and, desc, eq, inArray, isNull, type SQL } from "drizzle-orm";
import { Database, DRIZZLE } from "../database.module";
import { pages } from "../schemas/pages";
import { users } from "../schemas/users";
import type { LinkAccess } from "../../model/sharing.model";
import { BaseRepository, updateWithRevision } from "./base.repository";
import { liveShareCount } from "./share-count";

export interface PageSummaryRow {
  id: string;
  title: string;
  projectId: string | null;
  folderId: string | null;
  contentMd: string;
  updatedAt: Date;
  createdAt: Date;
  creator: { id: string; name: string; email: string } | null;
  linkAccess: LinkAccess;
  /** ISO time it was published, or null. */
  publishedAt: string | null;
  /** Live per-person grants ("people with access"). */
  sharedCount: number;
}

@Injectable()
export class PagesRepository extends BaseRepository<typeof pages> {
  constructor(@Inject(DRIZZLE) db: Database) {
    super(db, pages);
  }

  /** A content save: revision +1, only while still at `baseRevision` when given. Null when missing or stale. */
  updateContent(id: string, patch: Partial<typeof pages.$inferInsert>, baseRevision?: number) {
    return updateWithRevision<typeof pages.$inferSelect>(this.db, pages, id, patch, baseRevision);
  }

  /** Standalone notes (not owned by a stack), in or out of projects. */
  listStandalone(workspaceId: string): Promise<PageSummaryRow[]> {
    return this.listSummaries(and(eq(pages.workspaceId, workspaceId), isNull(pages.stackId))!);
  }

  listByProject(projectId: string): Promise<PageSummaryRow[]> {
    return this.listSummaries(eq(pages.projectId, projectId));
  }

  async findActiveByStack(stackId: string) {
    const rows = await this.db
      .select()
      .from(pages)
      .where(and(eq(pages.stackId, stackId), isNull(pages.deletedAt)))
      .limit(1);
    return rows[0] ?? null;
  }

  /** Each stack's note, for lists: only what a card shows, not the document. */
  async findActiveByStacks(stackIds: string[]) {
    if (stackIds.length === 0) return new Map<string, { title: string; contentMd: string }>();
    const rows = await this.db
      .select({ stackId: pages.stackId, title: pages.title, contentMd: pages.contentMd })
      .from(pages)
      .where(and(inArray(pages.stackId, stackIds), isNull(pages.deletedAt)));
    return new Map(rows.map((r) => [r.stackId!, { title: r.title, contentMd: r.contentMd }]));
  }

  /** True if the stack already has a non-deleted page (1:1 invariant). */
  /** Notes' markdown by id (for text search over notes the caller can already list). */
  async markdownByIds(ids: string[]): Promise<{ id: string; contentMd: string }[]> {
    if (!ids.length) return [];
    return this.db.select({ id: pages.id, contentMd: pages.contentMd }).from(pages).where(and(inArray(pages.id, ids), isNull(pages.deletedAt)));
  }

  async hasActiveInStack(stackId: string): Promise<boolean> {
    return (await this.findActiveByStack(stackId)) !== null;
  }

  async softDeleteById(id: string) {
    const rows = await this.db
      .update(pages)
      .set({ deletedAt: new Date() })
      .where(eq(pages.id, id))
      .returning();
    return rows[0] ?? null;
  }

  private async listSummaries(where: SQL): Promise<PageSummaryRow[]> {
    const rows = await this.db
      .select({
        id: pages.id,
        title: pages.title,
        projectId: pages.projectId,
        folderId: pages.folderId,
        contentMd: pages.contentMd,
        updatedAt: pages.updatedAt,
        createdAt: pages.createdAt,
        creatorId: users.id,
        creatorName: users.name,
        creatorEmail: users.email,
        linkAccess: pages.linkAccess,
        publishedAt: pages.publishedAt,
        sharedCount: liveShareCount("page", pages),
      })
      .from(pages)
      .leftJoin(users, eq(pages.createdByUserId, users.id))
      .where(and(where, isNull(pages.deletedAt)))
      .orderBy(desc(pages.updatedAt));

    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      projectId: r.projectId,
      folderId: r.folderId,
      contentMd: r.contentMd,
      updatedAt: r.updatedAt,
      createdAt: r.createdAt,
      creator:
        r.creatorId && r.creatorName && r.creatorEmail
          ? { id: r.creatorId, name: r.creatorName, email: r.creatorEmail }
          : null,
      linkAccess: r.linkAccess,
      publishedAt: r.publishedAt ? r.publishedAt.toISOString() : null,
      sharedCount: Number(r.sharedCount),
    }));
  }
}
