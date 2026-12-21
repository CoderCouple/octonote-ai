import { Inject, Injectable } from "@nestjs/common";
import { desc, eq, getTableColumns, sql } from "drizzle-orm";
import { Database, DRIZZLE } from "../database.module";
import { canvases } from "../schemas/canvases";
import { projects } from "../schemas/projects";
import { pages } from "../schemas/pages";
import { stacks } from "../schemas/stacks";
import { decks } from "../schemas/decks";
import { studioItems } from "../schemas/studio";
import { BaseRepository } from "./base.repository";
import { liveShareCount } from "./share-count";
import type { Tx } from "./folders.repository";
import { folders } from "../schemas/folders";

@Injectable()
export class ProjectsRepository extends BaseRepository<typeof projects> {
  constructor(@Inject(DRIZZLE) db: Database) {
    super(db, projects);
  }

  /** `viewerId` scopes the studio count to what that person can see (their own items and published ones). */
  listByWorkspace(workspaceId: string, viewerId?: string) {
    return this.db
      .select({
        ...getTableColumns(projects),
        sharedCount: liveShareCount("project", projects),
        // What's inside, for grid cards ("5 notes · 3 canvases"). The outer
        // id is qualified by hand, as in liveShareCount.
        noteCount: sql<number>`(select count(*)::int from ${pages} where ${pages.projectId} = "projects"."id" and ${pages.deletedAt} is null)`,
        canvasCount: sql<number>`(select count(*)::int from ${canvases} where ${canvases.projectId} = "projects"."id" and ${canvases.deletedAt} is null)`,
        stackCount: sql<number>`(select count(*)::int from ${stacks} where ${stacks.projectId} = "projects"."id" and ${stacks.archivedAt} is null)`,
        deckCount: sql<number>`(select count(*)::int from ${decks} where ${decks.projectId} = "projects"."id" and ${decks.deletedAt} is null)`,
        studioCount: viewerId
          ? sql<number>`(select count(*)::int from ${studioItems} where ${studioItems.projectId} = "projects"."id" and (${studioItems.userId} = ${viewerId} or ${studioItems.publishedAt} is not null))`
          : sql<number>`(select count(*)::int from ${studioItems} where ${studioItems.projectId} = "projects"."id" and ${studioItems.publishedAt} is not null)`,
        folderCount: sql<number>`(select count(*)::int from ${folders} where ${folders.projectId} = "projects"."id")`,
      })
      .from(projects)
      .where(eq(projects.workspaceId, workspaceId))
      .orderBy(desc(projects.updatedAt));
  }

  /**
   * Children are released to the top level by ON DELETE SET NULL; its
   * folders cascade. Items must be out of their folders first
   * (FoldersRepository.clearProject, in the same transaction).
   */
  async hardDeleteById(id: string, tx: Tx | Database = this.db) {
    const rows = await tx.delete(projects).where(eq(projects.id, id)).returning();
    return rows[0] ?? null;
  }
}
