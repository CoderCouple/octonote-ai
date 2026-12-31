import { Inject, Injectable } from "@nestjs/common";
import { and, desc, eq, isNull, type SQL } from "drizzle-orm";
import { Database, DRIZZLE } from "../database.module";
import { canvases } from "../schemas/canvases";
import { stacks } from "../schemas/stacks";
import { users } from "../schemas/users";
import type { LinkAccess } from "../../model/sharing.model";
import { BaseRepository, updateWithRevision } from "./base.repository";
import { liveShareCount } from "./share-count";

export interface CanvasSummaryRow {
  id: string;
  title: string;
  stackId: string | null;
  stackName: string | null;
  projectId: string | null;
  folderId: string | null;
  thumbnailUrl: string | null;
  createdAt: Date;
  updatedAt: Date;
  creator: { id: string; name: string; email: string } | null;
  linkAccess: LinkAccess;
  /** ISO time it was published, or null. */
  publishedAt: string | null;
  /** Live per-person grants ("people with access"). */
  sharedCount: number;
}

@Injectable()
export class CanvasesRepository extends BaseRepository<typeof canvases> {
  constructor(@Inject(DRIZZLE) db: Database) {
    super(db, canvases);
  }

  /** A content save: revision +1, only while still at `baseRevision` when given. Null when missing or stale. */
  updateContent(id: string, patch: Partial<typeof canvases.$inferInsert>, baseRevision?: number) {
    return updateWithRevision<typeof canvases.$inferSelect>(this.db, canvases, id, patch, baseRevision);
  }

  /** Standalone canvases (not owned by a stack), in or out of projects. */
  listStandalone(workspaceId: string): Promise<CanvasSummaryRow[]> {
    return this.listSummaries(
      and(eq(canvases.workspaceId, workspaceId), isNull(canvases.stackId))!,
    );
  }

  /** Every canvas incl. stack-owned ones — feeds the notes `/canvas` picker. */
  listAllInWorkspace(workspaceId: string): Promise<CanvasSummaryRow[]> {
    return this.listSummaries(eq(canvases.workspaceId, workspaceId));
  }

  listByProject(projectId: string): Promise<CanvasSummaryRow[]> {
    return this.listSummaries(eq(canvases.projectId, projectId));
  }

  async findActiveByStack(stackId: string) {
    const rows = await this.db
      .select()
      .from(canvases)
      .where(and(eq(canvases.stackId, stackId), isNull(canvases.deletedAt)))
      .limit(1);
    return rows[0] ?? null;
  }

  async hasActiveInStack(stackId: string): Promise<boolean> {
    return (await this.findActiveByStack(stackId)) !== null;
  }

  async softDeleteById(id: string) {
    const rows = await this.db
      .update(canvases)
      .set({ deletedAt: new Date() })
      .where(eq(canvases.id, id))
      .returning();
    return rows[0] ?? null;
  }

  private async listSummaries(where: SQL): Promise<CanvasSummaryRow[]> {
    const rows = await this.db
      .select({
        id: canvases.id,
        title: canvases.title,
        stackId: canvases.stackId,
        stackName: stacks.name,
        projectId: canvases.projectId,
        folderId: canvases.folderId,
        thumbnailUrl: canvases.thumbnailUrl,
        createdAt: canvases.createdAt,
        updatedAt: canvases.updatedAt,
        creatorId: users.id,
        creatorName: users.name,
        creatorEmail: users.email,
        linkAccess: canvases.linkAccess,
        publishedAt: canvases.publishedAt,
        sharedCount: liveShareCount("canvas", canvases),
      })
      .from(canvases)
      .leftJoin(stacks, eq(canvases.stackId, stacks.id))
      .leftJoin(users, eq(canvases.createdByUserId, users.id))
      .where(and(where, isNull(canvases.deletedAt)))
      .orderBy(desc(canvases.updatedAt));

    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      stackId: r.stackId,
      stackName: r.stackName,
      projectId: r.projectId,
      folderId: r.folderId,
      thumbnailUrl: r.thumbnailUrl,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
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
