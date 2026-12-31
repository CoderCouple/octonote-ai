/**
 * BaseRepository — generic CRUD primitives for tables keyed by a `id` column.
 *
 * Concrete repositories extend this class and add the domain-specific queries
 * they need (e.g., listByWorkspace, findBySlug). They MUST NOT contain
 * business rules — those live in the service layer.
 *
 * Usage:
 *   @Injectable()
 *   export class WorkspacesRepository extends BaseRepository<typeof workspaces> {
 *     constructor(@Inject(DRIZZLE) db: Database) { super(db, workspaces); }
 *     async findBySlug(slug: string) { ... }
 *   }
 */
import { and, eq, sql } from "drizzle-orm";
import type { PgTable, PgColumn } from "drizzle-orm/pg-core";
import type { Database } from "../database.module";

interface TableWithId {
  id: PgColumn;
}

interface TableWithRevision extends TableWithId {
  revision: PgColumn;
}

/**
 * Content saves on items with a `revision` column (pages, canvases, decks):
 * bumps the revision by one and, with `baseRevision`, only when the row is
 * still at it. Returns null when nothing matched (missing, or stale).
 */
export async function updateWithRevision<TSelect>(
  db: Database,
  table: PgTable & TableWithRevision,
  id: string,
  patch: Record<string, unknown>,
  baseRevision: number | undefined,
): Promise<TSelect | null> {
  const where =
    baseRevision === undefined ? eq(table.id, id) : and(eq(table.id, id), eq(table.revision, baseRevision));
  const rows = (await db
    .update(table)
    .set({ ...patch, revision: sql`${table.revision} + 1` } as never)
    .where(where)
    .returning()) as TSelect[];
  return rows[0] ?? null;
}

export abstract class BaseRepository<
  TTable extends PgTable & TableWithId,
  TSelect = TTable["$inferSelect"],
  TInsert = TTable["$inferInsert"],
> {
  protected constructor(
    protected readonly db: Database,
    protected readonly table: TTable,
  ) {}

  async findById(id: string): Promise<TSelect | null> {
    const rows = (await this.db
      .select()
      .from(this.table as PgTable)
      .where(eq(this.table.id, id))
      .limit(1)) as TSelect[];
    return rows[0] ?? null;
  }

  async insert(values: TInsert): Promise<TSelect> {
    const rows = (await this.db
      .insert(this.table as PgTable)
      .values(values as never)
      .returning()) as TSelect[];
    if (!rows[0]) throw new Error(`Insert failed on ${(this.table as { _: { name?: string } })._?.name ?? "table"}`);
    return rows[0];
  }

  async updateById(id: string, patch: Partial<TInsert>): Promise<TSelect | null> {
    const rows = (await this.db
      .update(this.table as PgTable)
      .set(patch as never)
      .where(eq(this.table.id, id))
      .returning()) as TSelect[];
    return rows[0] ?? null;
  }

  async deleteById(id: string): Promise<void> {
    await this.db
      .delete(this.table as PgTable)
      .where(eq(this.table.id, id));
  }
}
