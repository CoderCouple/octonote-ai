import { Inject, Injectable } from "@nestjs/common";
import { and, desc, eq, inArray, isNull, notExists, sql } from "drizzle-orm";
import type { HistoryKind } from "@octonote/shared";
import { Database, DRIZZLE } from "../database.module";
import { canvases } from "../schemas/canvases";
import { decks } from "../schemas/decks";
import { itemRevisions, projectVersionItems, projectVersions } from "../schemas/history";
import { pages } from "../schemas/pages";
import { stacks } from "../schemas/stacks";
import { users } from "../schemas/users";

export type ItemRevisionRow = typeof itemRevisions.$inferSelect;
export type ProjectVersionRow = typeof projectVersions.$inferSelect;
export type ProjectVersionItemRow = typeof projectVersionItems.$inferSelect;

/** A row with who saved it (null when they're gone or unknown). */
export interface ItemRevisionListRow {
  revision: number;
  savedAt: Date;
  via: string;
  agent: string | null;
  savedBy: { id: string; name: string; email: string } | null;
}

export interface ProjectVersionWithItems extends ProjectVersionRow {
  creator: { id: string; name: string; email: string } | null;
  items: ProjectVersionItemRow[];
}

/** What a project version records of an item (content is read separately). */
export interface ProjectItemRow {
  kind: HistoryKind;
  id: string;
  title: string;
  revision: number;
  stackId: string | null;
}

@Injectable()
export class HistoryRepository {
  constructor(@Inject(DRIZZLE) private readonly db: Database) {}

  // ---- item snapshots ------------------------------------------------------

  async latestRevision(itemId: string): Promise<ItemRevisionRow | null> {
    const [row] = await this.db
      .select()
      .from(itemRevisions)
      .where(eq(itemRevisions.itemId, itemId))
      .orderBy(desc(itemRevisions.revision))
      .limit(1);
    return row ?? null;
  }

  /** The newest snapshot's revision of each item. */
  async latestRevisions(itemIds: string[]): Promise<Map<string, ItemRevisionRow>> {
    if (itemIds.length === 0) return new Map();
    const rows = await this.db
      .selectDistinctOn([itemRevisions.itemId])
      .from(itemRevisions)
      .where(inArray(itemRevisions.itemId, itemIds))
      .orderBy(itemRevisions.itemId, desc(itemRevisions.revision));
    return new Map(rows.map((r) => [r.itemId, r]));
  }

  async findRevision(itemId: string, revision: number): Promise<ItemRevisionRow | null> {
    const [row] = await this.db
      .select()
      .from(itemRevisions)
      .where(and(eq(itemRevisions.itemId, itemId), eq(itemRevisions.revision, revision)))
      .limit(1);
    return row ?? null;
  }

  async findRevisionsByIds(ids: string[]): Promise<Map<string, ItemRevisionRow>> {
    if (ids.length === 0) return new Map();
    const rows = await this.db.select().from(itemRevisions).where(inArray(itemRevisions.id, ids));
    return new Map(rows.map((r) => [r.id, r]));
  }

  /** Inserts a snapshot; when that revision is already stored (a race), returns the stored one. */
  async insertRevision(values: typeof itemRevisions.$inferInsert): Promise<ItemRevisionRow> {
    const [row] = await this.db.insert(itemRevisions).values(values).onConflictDoNothing().returning();
    if (row) return row;
    const existing = await this.findRevision(values.itemId, values.revision);
    if (!existing) throw new Error("Snapshot insert failed");
    return existing;
  }

  async updateRevision(id: string, patch: Partial<typeof itemRevisions.$inferInsert>): Promise<ItemRevisionRow | null> {
    const [row] = await this.db.update(itemRevisions).set(patch).where(eq(itemRevisions.id, id)).returning();
    return row ?? null;
  }

  /** Deletes an item's snapshots beyond the newest `keep`, except ones a project version uses. */
  async prune(itemId: string, keep: number): Promise<void> {
    const extra = this.db
      .select({ id: itemRevisions.id })
      .from(itemRevisions)
      .where(eq(itemRevisions.itemId, itemId))
      .orderBy(desc(itemRevisions.revision))
      .offset(keep);
    await this.db
      .delete(itemRevisions)
      .where(
        and(
          inArray(itemRevisions.id, extra),
          notExists(
            this.db
              .select({ one: sql`1` })
              .from(projectVersionItems)
              .where(eq(projectVersionItems.revisionId, itemRevisions.id)),
          ),
        ),
      );
  }

  async countRevisions(itemId: string): Promise<number> {
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(itemRevisions)
      .where(eq(itemRevisions.itemId, itemId));
    return row?.n ?? 0;
  }

  async listRevisions(itemId: string, limit: number): Promise<ItemRevisionListRow[]> {
    const rows = await this.db
      .select({
        revision: itemRevisions.revision,
        savedAt: itemRevisions.savedAt,
        via: itemRevisions.via,
        agent: itemRevisions.agent,
        userId: users.id,
        userName: users.name,
        userEmail: users.email,
      })
      .from(itemRevisions)
      .leftJoin(users, eq(itemRevisions.savedByUserId, users.id))
      .where(eq(itemRevisions.itemId, itemId))
      .orderBy(desc(itemRevisions.revision))
      .limit(limit);
    return rows.map((r) => ({
      revision: r.revision,
      savedAt: r.savedAt,
      via: r.via,
      agent: r.agent,
      savedBy: r.userId ? { id: r.userId, name: r.userName ?? "", email: r.userEmail ?? "" } : null,
    }));
  }

  // ---- project versions ----------------------------------------------------

  /** Every live note, canvas and deck of a project, folders included, and the note and canvas of its stacks. */
  async projectItems(projectId: string): Promise<ProjectItemRow[]> {
    const [notes, boards, slideDecks, stackNotes, stackBoards] = await Promise.all([
      this.db
        .select({ id: pages.id, title: pages.title, revision: pages.revision })
        .from(pages)
        .where(and(eq(pages.projectId, projectId), isNull(pages.deletedAt))),
      this.db
        .select({ id: canvases.id, title: canvases.title, revision: canvases.revision })
        .from(canvases)
        .where(and(eq(canvases.projectId, projectId), isNull(canvases.deletedAt))),
      this.db
        .select({ id: decks.id, title: decks.title, revision: decks.revision })
        .from(decks)
        .where(and(eq(decks.projectId, projectId), isNull(decks.deletedAt))),
      this.db
        .select({ id: pages.id, title: pages.title, revision: pages.revision, stackId: pages.stackId })
        .from(pages)
        .innerJoin(stacks, eq(pages.stackId, stacks.id))
        .where(and(eq(stacks.projectId, projectId), isNull(stacks.archivedAt), isNull(pages.deletedAt))),
      this.db
        .select({ id: canvases.id, title: canvases.title, revision: canvases.revision, stackId: canvases.stackId })
        .from(canvases)
        .innerJoin(stacks, eq(canvases.stackId, stacks.id))
        .where(and(eq(stacks.projectId, projectId), isNull(stacks.archivedAt), isNull(canvases.deletedAt))),
    ]);
    return [
      ...notes.map((r) => ({ kind: "page" as const, ...r, stackId: null })),
      ...boards.map((r) => ({ kind: "canvas" as const, ...r, stackId: null })),
      ...slideDecks.map((r) => ({ kind: "deck" as const, ...r, stackId: null })),
      ...stackNotes.map((r) => ({ kind: "page" as const, ...r })),
      ...stackBoards.map((r) => ({ kind: "canvas" as const, ...r })),
    ];
  }

  async insertVersion(
    version: typeof projectVersions.$inferInsert,
    items: Omit<typeof projectVersionItems.$inferInsert, "versionId">[],
  ): Promise<ProjectVersionRow> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.insert(projectVersions).values(version).returning();
      if (!row) throw new Error("Version insert failed");
      if (items.length > 0) {
        await tx.insert(projectVersionItems).values(items.map((i) => ({ ...i, versionId: row.id })));
      }
      return row;
    });
  }

  async findVersion(id: string): Promise<ProjectVersionWithItems | null> {
    const [row] = await this.withCreators(eq(projectVersions.id, id));
    return row ?? null;
  }

  listVersions(projectId: string, limit: number): Promise<ProjectVersionWithItems[]> {
    return this.withCreators(eq(projectVersions.projectId, projectId), limit);
  }

  private async withCreators(where: ReturnType<typeof eq>, limit = 1): Promise<ProjectVersionWithItems[]> {
    const rows = await this.db
      .select({ version: projectVersions, userId: users.id, userName: users.name, userEmail: users.email })
      .from(projectVersions)
      .leftJoin(users, eq(projectVersions.createdByUserId, users.id))
      .where(where)
      .orderBy(desc(projectVersions.createdAt), desc(projectVersions.id))
      .limit(limit);
    if (rows.length === 0) return [];
    const items = await this.db
      .select()
      .from(projectVersionItems)
      .where(
        inArray(
          projectVersionItems.versionId,
          rows.map((r) => r.version.id),
        ),
      );
    const byVersion = new Map<string, ProjectVersionItemRow[]>();
    for (const item of items) byVersion.set(item.versionId, [...(byVersion.get(item.versionId) ?? []), item]);
    return rows.map((r) => ({
      ...r.version,
      creator: r.userId ? { id: r.userId, name: r.userName ?? "", email: r.userEmail ?? "" } : null,
      items: byVersion.get(r.version.id) ?? [],
    }));
  }
}
