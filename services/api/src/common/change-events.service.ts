import { Inject, Injectable, Optional } from "@nestjs/common";
import { Database, DRIZZLE } from "../db/database.module";
import { changeEvents } from "../db/schema";
import { ProductAnalytics, type ProductEvent } from "./product-analytics.service";
import { LiveEventsService } from "./live-events.service";
import { requestOrigin } from "./request-origin";

/** Entity types open editors follow live (GET /live). */
const LIVE_ENTITIES = new Set(["page", "canvas", "deck"]);

/** Change-log actions that are also product-analytics events. */
const PRODUCT_EVENTS: Record<string, ProductEvent> = {
  "workspace.create": "workspace_created",
  "page.create": "note_created",
  "canvas.create": "canvas_created",
  "stack.create": "stack_created",
  "project.create": "project_created",
  "share.grant": "item_shared",
  "share.invite": "item_shared",
};

export interface RecordChangeInput {
  workspaceId: string;
  userId?: string | null;
  entityType: string;
  entityId: string;
  action: string;
  before?: unknown;
  after?: unknown;
  patch?: unknown;
  /** The item's revision after this change, when its content changed (live events carry it). */
  revision?: number | null;
}

@Injectable()
export class ChangeEventsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    // Named explicitly: with `| null` the emitted type is Object and Nest would inject nothing.
    @Optional() @Inject(ProductAnalytics) private readonly analytics: ProductAnalytics | null = null,
    @Optional() @Inject(LiveEventsService) private readonly live: LiveEventsService | null = null,
  ) {}

  async record(input: RecordChangeInput) {
    const [row] = await this.db
      .insert(changeEvents)
      .values({
        workspaceId: input.workspaceId,
        userId: input.userId ?? null,
        entityType: input.entityType,
        entityId: input.entityId,
        action: input.action,
        before: (input.before as never) ?? null,
        after: (input.after as never) ?? null,
        patch: (input.patch as never) ?? null,
      })
      .returning();
    this.track(input);
    this.publishLive(input);
    return row;
  }

  private publishLive(input: RecordChangeInput) {
    if (!this.live || !LIVE_ENTITIES.has(input.entityType)) return;
    const fields = (input.patch as { fields?: unknown } | null)?.fields;
    this.live.publish({
      workspaceId: input.workspaceId,
      kind: input.entityType as "page" | "canvas" | "deck",
      id: input.entityId,
      action: input.action,
      revision: input.revision ?? null,
      fields: Array.isArray(fields) ? fields.filter((f): f is string => typeof f === "string") : [],
      userId: input.userId ?? null,
      origin: requestOrigin(),
      at: new Date().toISOString(),
    });
  }

  private track(input: RecordChangeInput) {
    if (!this.analytics?.enabled || !input.userId) return;
    // Shares record the shared item's kind in `after` (never the email or role are sent).
    const entity = input.entityType === "resource_share" ? (input.after as { kind?: string } | null)?.kind : input.entityType;
    const kind = entity === "page" ? "note" : entity;
    if (input.action.endsWith(".publish")) {
      void this.analytics.capture(input.userId, "item_published", { kind });
      return;
    }
    const event = PRODUCT_EVENTS[input.action];
    if (!event) return;
    void this.analytics.capture(
      input.userId,
      event,
      event === "item_shared" ? { kind, toNewPerson: input.action === "share.invite" } : {},
    );
  }
}
