import { Inject, Injectable } from "@nestjs/common";
import { and, desc, eq, getTableColumns, inArray, isNull, type SQL } from "drizzle-orm";
import { Database, DRIZZLE } from "../database.module";
import { canvases } from "../schemas/canvases";
import { pages } from "../schemas/pages";
import { stacks } from "../schemas/stacks";
import { users } from "../schemas/users";
import { BaseRepository } from "./base.repository";
import { liveShareCount } from "./share-count";

export interface CreatorSummary {
  id: string;
  name: string;
  email: string;
}

export type StackRowWithCounts = typeof stacks.$inferSelect & {
  hasNote: boolean;
  hasCanvas: boolean;
  /** The stack canvas's thumbnail (grid views). */
  thumbnailUrl: string | null;
  creator: CreatorSummary | null;
  sharedCount: number;
};

@Injectable()
export class StacksRepository extends BaseRepository<typeof stacks> {
  constructor(@Inject(DRIZZLE) db: Database) {
    super(db, stacks);
  }

  listByWorkspace(workspaceId: string): Promise<StackRowWithCounts[]> {
    return this.listWithCounts(eq(stacks.workspaceId, workspaceId));
  }

  listByProject(projectId: string): Promise<StackRowWithCounts[]> {
    return this.listWithCounts(eq(stacks.projectId, projectId));
  }

  /** Active stacks annotated with note/canvas presence and creator. */
  private async listWithCounts(where: SQL): Promise<StackRowWithCounts[]> {
    const stackRows = await this.db
      .select({ ...getTableColumns(stacks), sharedCount: liveShareCount("stack", stacks) })
      .from(stacks)
      .where(and(where, isNull(stacks.archivedAt)))
      .orderBy(desc(stacks.updatedAt));

    if (stackRows.length === 0) return [];

    const stackIds = stackRows.map((p) => p.id);
    const creatorIds = Array.from(new Set(stackRows.map((p) => p.createdByUserId)));

    const [pageRows, canvasRows, creatorRows] = await Promise.all([
      this.db
        .select({ stackId: pages.stackId })
        .from(pages)
        .where(and(inArray(pages.stackId, stackIds), isNull(pages.deletedAt))),
      this.db
        .select({ stackId: canvases.stackId, thumbnailUrl: canvases.thumbnailUrl })
        .from(canvases)
        .where(and(inArray(canvases.stackId, stackIds), isNull(canvases.deletedAt))),
      this.db
        .select({ id: users.id, name: users.name, email: users.email })
        .from(users)
        .where(inArray(users.id, creatorIds)),
    ]);

    const hasNoteSet = new Set(pageRows.map((r) => r.stackId));
    const hasCanvasSet = new Set(canvasRows.map((r) => r.stackId));
    const thumbByStack = new Map(canvasRows.map((r) => [r.stackId, r.thumbnailUrl]));
    const creatorById = new Map(creatorRows.map((r) => [r.id, r]));

    return stackRows.map((row) => ({
      ...row,
      hasNote: hasNoteSet.has(row.id),
      hasCanvas: hasCanvasSet.has(row.id),
      thumbnailUrl: thumbByStack.get(row.id) ?? null,
      creator: creatorById.get(row.createdByUserId) ?? null,
      sharedCount: Number(row.sharedCount),
    }));
  }

  /** A stack never exists without its note + canvas, so all three insert atomically. */
  async insertWithPair(input: {
    stack: typeof stacks.$inferInsert;
    noteTitle: string;
    canvasTitle: string;
    /** An empty octodraw canvas document. */
    canvasDocument: unknown;
  }) {
    return this.db.transaction(async (tx) => {
      const [stack] = await tx.insert(stacks).values(input.stack).returning();
      if (!stack) throw new Error("Insert failed on stacks");
      const common = {
        workspaceId: stack.workspaceId,
        stackId: stack.id,
        createdByUserId: stack.createdByUserId,
        document: {},
      };
      const [page] = await tx
        .insert(pages)
        .values({ ...common, title: input.noteTitle })
        .returning();
      const [canvas] = await tx
        .insert(canvases)
        .values({ ...common, title: input.canvasTitle, document: input.canvasDocument })
        .returning();
      if (!page || !canvas) throw new Error("Insert failed on stack pair");
      return { stack, page, canvas };
    });
  }

  async archiveById(id: string) {
    const rows = await this.db
      .update(stacks)
      .set({ archivedAt: new Date() })
      .where(eq(stacks.id, id))
      .returning();
    return rows[0] ?? null;
  }
}
