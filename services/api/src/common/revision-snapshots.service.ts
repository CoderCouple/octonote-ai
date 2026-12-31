/**
 * Keeps the snapshots behind version history (item_revisions). Notes,
 * canvases and decks call `afterSave` on every content save. Saves by the
 * same person from the same place within REVISION_SNAPSHOT_WINDOW_MS of a
 * snapshot's start update that snapshot in place, so an item gets at most one
 * per window and the newest snapshot is always its current content. Kept
 * snapshots (a project version uses them, or one was taken before a restore)
 * are never written over: the next save starts a new one.
 */
import { Injectable, Logger } from "@nestjs/common";
import { ITEM_REVISIONS_MAX, REVISION_SNAPSHOT_WINDOW_MS, type HistoryKind } from "@octonote/shared";
import { HistoryRepository, type ItemRevisionRow } from "../db/repository/history.repository";
import { requestOrigin } from "./request-origin";

export interface SnapshotSource {
  id: string;
  workspaceId: string;
  revision: number;
  document: unknown;
  /** Notes only. */
  contentMd?: string | null;
  updatedAt?: Date;
}

export interface SnapshotAuthor {
  userId: string | null;
  via: string;
  agent: string | null;
}

@Injectable()
export class RevisionSnapshotsService {
  private readonly logger = new Logger(RevisionSnapshotsService.name);

  constructor(private readonly repo: HistoryRepository) {}

  /**
   * After a content save. Never fails the save: the content is already
   * stored, and a 500 here would make the editor retry on a stale revision.
   */
  async afterSave(kind: HistoryKind, item: SnapshotSource, actorUserId: string): Promise<void> {
    try {
      const origin = requestOrigin();
      await this.record(kind, item, { userId: actorUserId, via: origin.via, agent: origin.agent });
    } catch (err) {
      this.logger.warn(`Snapshot of ${item.id} r${item.revision} failed: ${(err as Error).message}`);
    }
  }

  /**
   * A kept snapshot of the item's current content (for a project version, or
   * before a restore). Reuses the newest snapshot when it is that revision;
   * otherwise (content from before history was kept) stores one with no author.
   */
  async keepCurrent(kind: HistoryKind, item: SnapshotSource): Promise<ItemRevisionRow> {
    return this.record(kind, item, { userId: null, via: "web", agent: null }, { keep: true, savedAt: item.updatedAt });
  }

  async record(
    kind: HistoryKind,
    item: SnapshotSource,
    by: SnapshotAuthor,
    { keep = false, savedAt }: { keep?: boolean; savedAt?: Date } = {},
  ): Promise<ItemRevisionRow> {
    const latest = await this.repo.latestRevision(item.id);
    if (latest && latest.revision === item.revision) {
      if (keep && !latest.kept) return (await this.repo.updateRevision(latest.id, { kept: true })) ?? latest;
      return latest;
    }
    // A newer revision is already stored (saves raced): leave history alone.
    if (latest && latest.revision > item.revision) return latest;

    const now = new Date();
    const content = {
      revision: item.revision,
      document: (item.document ?? {}) as never,
      contentMd: kind === "page" ? (item.contentMd ?? "") : null,
    };
    if (
      latest &&
      !latest.kept &&
      latest.savedByUserId === by.userId &&
      latest.via === by.via &&
      latest.agent === by.agent &&
      now.getTime() - latest.windowStartedAt.getTime() < REVISION_SNAPSHOT_WINDOW_MS
    ) {
      const updated = await this.repo.updateRevision(latest.id, { ...content, savedAt: now, kept: keep });
      if (updated) return updated;
    }
    const row = await this.repo.insertRevision({
      workspaceId: item.workspaceId,
      itemKind: kind,
      itemId: item.id,
      ...content,
      savedByUserId: by.userId,
      via: by.via,
      agent: by.agent,
      windowStartedAt: now,
      savedAt: savedAt ?? now,
      kept: keep,
    });
    await this.repo.prune(item.id, ITEM_REVISIONS_MAX);
    return row;
  }
}
