import { Inject, Injectable } from "@nestjs/common";
import { and, desc, eq, isNotNull, or, type SQL } from "drizzle-orm";
import { Database, DRIZZLE } from "../database.module";
import { studioItems, type StudioItemRow } from "../schemas/studio";
import { BaseRepository } from "./base.repository";

/**
 * Studio items as seen by someone other than through Studio itself (a
 * project's contents). Items are private to their maker until published, so
 * a viewer sees their own items plus published ones; nobody signed in sees
 * only published ones.
 */
export function visibleStudioItem(viewerId: string | null): SQL {
  return viewerId ? or(eq(studioItems.userId, viewerId), isNotNull(studioItems.publishedAt))! : isNotNull(studioItems.publishedAt);
}

@Injectable()
export class StudioRepository extends BaseRepository<typeof studioItems> {
  constructor(@Inject(DRIZZLE) db: Database) {
    super(db, studioItems);
  }

  /** Items in a project that this viewer may see, newest first. */
  listByProject(projectId: string, viewerId: string | null): Promise<StudioItemRow[]> {
    return this.db
      .select()
      .from(studioItems)
      .where(and(eq(studioItems.projectId, projectId), visibleStudioItem(viewerId)))
      .orderBy(desc(studioItems.updatedAt));
  }
}
