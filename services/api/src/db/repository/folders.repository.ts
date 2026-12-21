import { Inject, Injectable } from "@nestjs/common";
import { and, asc, count, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { Database, DRIZZLE } from "../database.module";
import { canvases } from "../schemas/canvases";
import { decks } from "../schemas/decks";
import { folders, type FolderRow } from "../schemas/folders";
import { pages } from "../schemas/pages";
import { stacks } from "../schemas/stacks";
import { studioItems } from "../schemas/studio";
import { BaseRepository } from "./base.repository";

/** A transaction handle (or the database itself), so callers can lock and write together. */
export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** The five kinds of item that can sit in a folder. */
const ITEM_TABLES = [pages, canvases, stacks, decks, studioItems] as const;

@Injectable()
export class FoldersRepository extends BaseRepository<typeof folders> {
  constructor(@Inject(DRIZZLE) db: Database) {
    super(db, folders);
  }

  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(fn);
  }

  async insertIn(tx: Tx, values: typeof folders.$inferInsert): Promise<FolderRow> {
    const [row] = await tx.insert(folders).values(values).returning();
    if (!row) throw new Error("Insert failed on folders");
    return row;
  }

  async updateIn(tx: Tx, id: string, patch: Partial<typeof folders.$inferInsert>): Promise<FolderRow | null> {
    const [row] = await tx.update(folders).set(patch).where(eq(folders.id, id)).returning();
    return row ?? null;
  }

  /** Only once reparentChildren has moved its contents out. */
  async deleteIn(tx: Tx, id: string): Promise<void> {
    await tx.delete(folders).where(eq(folders.id, id));
  }

  /** One flat query; clients build the tree (buildFolderTree). */
  listByProject(projectId: string, tx: Tx | Database = this.db): Promise<FolderRow[]> {
    return tx
      .select()
      .from(folders)
      .where(eq(folders.projectId, projectId))
      .orderBy(asc(folders.parentId), asc(folders.position), asc(folders.name));
  }

  listByWorkspace(workspaceId: string): Promise<FolderRow[]> {
    return this.db
      .select()
      .from(folders)
      .where(eq(folders.workspaceId, workspaceId))
      .orderBy(asc(folders.projectId), asc(folders.parentId), asc(folders.position), asc(folders.name));
  }

  /**
   * Locks every folder of the project until the transaction ends, so two
   * moves can't make a cycle (or go past the depth limit) between them.
   * Returns them, as listByProject does.
   */
  lockProject(tx: Tx, projectId: string): Promise<FolderRow[]> {
    return tx.select().from(folders).where(eq(folders.projectId, projectId)).for("update");
  }

  /** The highest position among the folder's sub-folders (or the project's top level), or -1. */
  async maxPosition(tx: Tx | Database, projectId: string, parentId: string | null): Promise<number> {
    const [row] = await tx
      .select({ max: sql<number | null>`max(${folders.position})` })
      .from(folders)
      .where(and(eq(folders.projectId, projectId), parentId ? eq(folders.parentId, parentId) : isNull(folders.parentId)));
    return row?.max === null || row?.max === undefined ? -1 : Number(row.max);
  }

  /**
   * Moves everything directly inside `folderId` up to `parentId` (null = the
   * project's top level): its sub-folders go after their new siblings, in
   * their order, and its items in all five tables (deleted ones too, so a
   * restore never points at a folder that's gone). Returns what moved.
   */
  async reparentChildren(
    tx: Tx,
    folder: Pick<FolderRow, "id" | "projectId">,
    parentId: string | null,
  ): Promise<{ folders: number; items: number }> {
    const base = await this.maxPosition(tx, folder.projectId, parentId);
    const children = await tx
      .select({ id: folders.id })
      .from(folders)
      .where(eq(folders.parentId, folder.id))
      .orderBy(asc(folders.position), asc(folders.name));
    let position = base + 1;
    for (const child of children) {
      await tx
        .update(folders)
        .set({ parentId, position: position++, updatedAt: new Date() })
        .where(eq(folders.id, child.id));
    }
    let items = 0;
    for (const table of ITEM_TABLES) {
      const moved = await tx
        .update(table)
        .set({ folderId: parentId })
        .where(and(eq(table.projectId, folder.projectId), eq(table.folderId, folder.id)))
        .returning({ id: table.id });
      items += moved.length;
    }
    return { folders: children.length, items };
  }

  /**
   * Takes every item of the project out of its folders, before the project
   * is deleted (its project_id is then set to null, which a folder_id would
   * refuse). Returns how many folders the project has, all of which go with it.
   */
  async clearProject(tx: Tx, projectId: string): Promise<number> {
    for (const table of ITEM_TABLES) {
      await tx
        .update(table)
        .set({ folderId: null })
        .where(and(eq(table.projectId, projectId), isNotNull(table.folderId)));
    }
    const [row] = await tx.select({ n: count() }).from(folders).where(eq(folders.projectId, projectId));
    return Number(row?.n ?? 0);
  }
}
