/**
 * Keeps the snapshots behind version history (item_revisions). Notes,
 * canvases and decks call `afterSave` on every content save. A save within
 * REVISION_SNAPSHOT_WINDOW_MS of the newest snapshot's start updates that
 * snapshot in place (recording who saved last), so the newest snapshot is
 * always the item's current content. The window is per item, not per
 * author: when someone else (or an agent) saves, a new snapshot starts only
 * while fewer than REVISION_SNAPSHOTS_PER_WINDOW began in the last window, so
 * people taking turns can't fill the 200-row cap in minutes.
 *
 * Every in-place write is conditional (still unkept, still the revision we
 * read), so a version keeping a snapshot, or two saves racing, never write
 * over content a version points at. Kept snapshots (a project version uses
 * them, or one was taken before a restore) are never written over.
 */
import { Injectable, Logger } from "@nestjs/common";
import { ITEM_REVISIONS_MAX, REVISION_SNAPSHOT_WINDOW_MS, REVISION_SNAPSHOTS_PER_WINDOW, type HistoryKind } from "@octonote/shared";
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
      if (!keep || latest.kept) return latest;
      const marked = await this.repo.markKept(latest.id, item.revision);
      if (marked) return marked;
      // A newer save took that row over meanwhile: store this revision's content (in hand) as its own kept row.
      return this.insert(kind, item, by, { keep, savedAt });
    }
    // A newer revision is already stored (saves raced): leave history alone.
    if (latest && latest.revision > item.revision && !keep) return latest;

    const now = new Date();
    if (!keep && latest && !latest.kept && now.getTime() - latest.windowStartedAt.getTime() < REVISION_SNAPSHOT_WINDOW_MS) {
      const sameSaver = latest.savedByUserId === by.userId && latest.via === by.via && latest.agent === by.agent;
      const split =
        !sameSaver &&
        (await this.repo.countWindowsSince(item.id, new Date(now.getTime() - REVISION_SNAPSHOT_WINDOW_MS))) < REVISION_SNAPSHOTS_PER_WINDOW;
      if (!split) {
        const updated = await this.repo.overwriteRevision(latest.id, latest.revision, {
          ...this.content(kind, item),
          savedAt: now,
          savedByUserId: by.userId,
          via: by.via,
          agent: by.agent,
        });
        if (updated) return updated;
        // Kept or moved on meanwhile; a newer save may already be stored.
        const again = await this.repo.latestRevision(item.id);
        if (again && again.revision >= item.revision) return again;
      }
    }
    return this.insert(kind, item, by, { keep, savedAt });
  }

  private content(kind: HistoryKind, item: SnapshotSource) {
    return {
      revision: item.revision,
      document: (item.document ?? {}) as never,
      contentMd: kind === "page" ? (item.contentMd ?? "") : null,
    };
  }

  private async insert(
    kind: HistoryKind,
    item: SnapshotSource,
    by: SnapshotAuthor,
    { keep, savedAt }: { keep: boolean; savedAt?: Date },
  ): Promise<ItemRevisionRow> {
    const now = new Date();
    let row = await this.repo.insertRevision({
      workspaceId: item.workspaceId,
      itemKind: kind,
      itemId: item.id,
      ...this.content(kind, item),
      savedByUserId: by.userId,
      via: by.via,
      agent: by.agent,
      windowStartedAt: now,
      savedAt: savedAt ?? now,
      kept: keep,
    });
    // That revision was already stored (a race): keep the stored row when asked.
    if (keep && !row.kept) row = (await this.repo.markKept(row.id, row.revision)) ?? row;
    await this.repo.prune(item.id, ITEM_REVISIONS_MAX);
    return row;
  }
}
