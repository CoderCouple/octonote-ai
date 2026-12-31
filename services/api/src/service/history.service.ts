/**
 * Version history: an item's revisions (snapshots kept by
 * RevisionSnapshotsService as it's saved) and project versions (the revision
 * every item of a project was at, with a message), which can be restored.
 *
 * Every read checks `view` and every write `edit` through PermissionsService,
 * on the item or the project. An old revision's content also needs more than
 * "anyone with the link": edit, or access by membership or a per-person
 * share, as in Google Docs (a link viewer mustn't read what the owner deleted
 * before sharing). Restoring is a normal content save through the item's own
 * service, so its revision goes up, its live event fires and it shows in
 * history like any other save; what it replaces is kept first.
 */
import { HttpException, HttpStatus, Injectable } from "@nestjs/common";
import {
  ITEM_REVISIONS_MAX,
  PROJECT_VERSIONS_MAX,
  type HistoryKind,
  type HistoryVia,
  type ItemRevision,
  type ItemRevisionContent,
  type ProjectVersion,
  type RestoreResult,
  type RevisionRestoreResult,
} from "@octonote/shared";
import { ChangeEventsService } from "../common/change-events.service";
import { AppError } from "../common/error/app-error";
import { ErrorCode } from "../common/error/error-codes";
import { BadRequest, Forbidden, NotFound, StaleRevision } from "../common/error/error-factory";
import { PermissionsService } from "../common/permissions.service";
import { requestOrigin } from "../common/request-origin";
import { RevisionSnapshotsService, type SnapshotSource } from "../common/revision-snapshots.service";
import { CanvasesRepository } from "../db/repository/canvases.repository";
import { DecksRepository } from "../db/repository/decks.repository";
import { HistoryRepository, type ProjectVersionWithItems } from "../db/repository/history.repository";
import { PagesRepository } from "../db/repository/pages.repository";
import { CanvasesService } from "./canvases.service";
import { DecksService } from "./decks.service";
import { PagesService } from "./pages.service";

/** Most revisions one list returns (the store keeps at most ITEM_REVISIONS_MAX anyway). */
const REVISIONS_LIST_MAX = 200;
const VERSIONS_LIST_MAX = PROJECT_VERSIONS_MAX;

/** Each version pins a full copy of every item, so saving them is limited per person. */
const VERSIONS_PER_HOUR = 30;
/** Restores (whole versions or single revisions) per person per hour, in memory per instance. */
const RESTORES_PER_HOUR = 60;
const HOUR = 3_600_000;

const VIAS: readonly HistoryVia[] = ["web", "cli", "mcp", "mobile"];
const asVia = (v: string): HistoryVia => (VIAS.includes(v as HistoryVia) ? (v as HistoryVia) : "web");

/** Names only, never emails: falls back to the start of the address when there's no name. */
const personOf = (p: { id: string; name: string; email: string }) => ({
  id: p.id,
  name: p.name.trim() || p.email.split("@")[0] || "",
});

const isStale = (err: unknown) => err instanceof AppError && err.code === ErrorCode.STALE_REVISION;

interface CurrentItem extends SnapshotSource {
  title: string;
  updatedAt: Date;
}

interface StoredContent {
  revision: number;
  document: unknown;
  contentMd: string | null;
}

@Injectable()
export class HistoryService {
  private readonly recentRestores = new Map<string, number[]>();

  constructor(
    private readonly repo: HistoryRepository,
    private readonly snapshots: RevisionSnapshotsService,
    private readonly permissions: PermissionsService,
    private readonly changeEvents: ChangeEventsService,
    private readonly pagesRepo: PagesRepository,
    private readonly canvasesRepo: CanvasesRepository,
    private readonly decksRepo: DecksRepository,
    private readonly pages: PagesService,
    private readonly canvases: CanvasesService,
    private readonly decks: DecksService,
  ) {}

  // ---- an item's revisions -------------------------------------------------

  async listRevisions(kind: HistoryKind, id: string, actorUserId: string): Promise<ItemRevision[]> {
    await this.permissions.require(actorUserId, { kind, id }, "view");
    const current = await this.current(kind, id);
    if (!current) throw NotFound("Not found.");
    const rows = await this.repo.listRevisions(id, REVISIONS_LIST_MAX);
    const list: ItemRevision[] = rows.map((r) => ({
      revision: r.revision,
      savedAt: r.savedAt.toISOString(),
      savedBy: r.savedBy ? personOf(r.savedBy) : null,
      via: asVia(r.via),
      agent: r.agent,
    }));
    // Content not saved since history was kept still has a current revision to show.
    if (list[0]?.revision !== current.revision) {
      list.unshift({ revision: current.revision, savedAt: current.updatedAt.toISOString(), savedBy: null, via: "web", agent: null });
    }
    return list;
  }

  async getRevision(kind: HistoryKind, id: string, revision: number, actorUserId: string): Promise<ItemRevisionContent> {
    const access = await this.permissions.require(actorUserId, { kind, id }, "view");
    const current = await this.current(kind, id);
    if (!current) throw NotFound("Not found.");
    // The current content is what a viewer sees anyway.
    if (revision === current.revision) return contentOf(kind, current);
    if (access.role === "viewer") await this.requireInvited(actorUserId, kind, id);
    const row = await this.repo.findRevision(id, revision);
    if (!row) throw NotFound("That revision isn't kept.");
    return contentOf(kind, row);
  }

  /**
   * Brings one item back to one of its revisions, as a new save. `baseRevision`
   * is the revision the caller saw as current: anything newer is refused with
   * 409, never overwritten. What it replaces is kept first, so it can be undone.
   */
  async restoreRevision(
    kind: HistoryKind,
    id: string,
    revision: number,
    baseRevision: number,
    actorUserId: string,
  ): Promise<RevisionRestoreResult> {
    await this.permissions.require(actorUserId, { kind, id }, "edit");
    const current = await this.current(kind, id);
    if (!current) throw NotFound("Not found.");
    if (current.revision !== baseRevision) throw StaleRevision(KIND_WORD[kind], current.revision);
    if (revision === current.revision) return { revision: current.revision };
    const row = await this.repo.findRevision(id, revision);
    if (!row) throw NotFound("That revision isn't kept.");
    this.limitRestores(actorUserId);
    await this.snapshots.keepCurrent(kind, current);
    return { revision: await this.write(kind, id, row, current.revision, actorUserId) };
  }

  // ---- project versions ----------------------------------------------------

  async listVersions(projectId: string, actorUserId: string): Promise<ProjectVersion[]> {
    await this.permissions.require(actorUserId, { kind: "project", id: projectId }, "view");
    return (await this.repo.listVersions(projectId, VERSIONS_LIST_MAX)).map(toVersion);
  }

  /** Records the current revision of every item in the project, keeping a snapshot of each. */
  async saveVersion(projectId: string, message: string, actorUserId: string): Promise<ProjectVersion> {
    const access = await this.permissions.require(actorUserId, { kind: "project", id: projectId }, "edit");
    if ((await this.repo.countVersionsBy(actorUserId, new Date(Date.now() - HOUR))) >= VERSIONS_PER_HOUR) {
      throw new AppError(ErrorCode.RATE_LIMITED, "That's a lot of versions in one hour. Please try again a little later.", HttpStatus.TOO_MANY_REQUESTS);
    }
    const items = await this.repo.projectItems(projectId);
    const latest = await this.repo.latestRevisions(items.map((i) => i.id));
    const recorded: { item: (typeof items)[number]; revisionId: string; revision: number }[] = [];
    for (const item of items) {
      const stored = latest.get(item.id);
      if (stored && stored.revision === item.revision) {
        // Kept only while it still holds that revision; a save that moved it on meanwhile falls through.
        const kept = stored.kept ? stored : await this.repo.markKept(stored.id, item.revision);
        if (kept) {
          recorded.push({ item, revisionId: kept.id, revision: item.revision });
          continue;
        }
      }
      // Not snapshotted yet (unchanged since history began), or just saved again: read its content now.
      const current = await this.current(item.kind, item.id);
      if (!current) continue; // deleted in the meantime
      const row = await this.snapshots.keepCurrent(item.kind, current);
      recorded.push({ item: { ...item, title: current.title }, revisionId: row.id, revision: row.revision });
    }
    const origin = requestOrigin();
    const version = await this.repo.insertVersion(
      { projectId, workspaceId: access.workspaceId, message, createdByUserId: actorUserId, via: origin.via, agent: origin.agent },
      recorded.map(({ item, revisionId, revision }) => ({
        itemKind: item.kind,
        itemId: item.id,
        stackId: item.stackId,
        title: item.title,
        revision,
        revisionId,
      })),
    );
    // Old versions go, and the snapshots only they held become prunable again.
    const freed = await this.repo.pruneVersions(projectId, PROJECT_VERSIONS_MAX);
    for (const itemId of freed) await this.repo.prune(itemId, ITEM_REVISIONS_MAX);
    await this.changeEvents.record({
      workspaceId: access.workspaceId,
      userId: actorUserId,
      entityType: "project",
      entityId: projectId,
      action: "project.version",
      after: { versionId: version.id, items: recorded.length },
    });
    const full = await this.repo.findVersion(version.id);
    return toVersion(full!);
  }

  /**
   * Writes the version's content back over its items (`itemIds`: only those).
   * Items deleted since, ones you can no longer edit and ones still at that
   * revision are left out. Each item's current content is kept first. One
   * item failing (changed again meanwhile, or old content that no longer
   * saves) doesn't stop the rest: it's reported in `skipped`.
   */
  async restore(versionId: string, itemIds: string[] | undefined, actorUserId: string): Promise<RestoreResult> {
    const version = await this.repo.findVersion(versionId);
    if (!version) throw NotFound("Version not found.");
    // 404 for people who can't see the project, 403 for its viewers.
    await this.permissions.require(actorUserId, { kind: "project", id: version.projectId }, "edit");

    let items = version.items;
    if (itemIds) {
      const inVersion = new Set(items.map((i) => i.itemId));
      const missing = itemIds.filter((id) => !inVersion.has(id));
      if (missing.length) throw BadRequest(`Not in this version: ${missing.slice(0, 5).join(", ")}.`);
      const wanted = new Set(itemIds);
      items = items.filter((i) => wanted.has(i.itemId));
    }
    this.limitRestores(actorUserId);
    const snapshots = await this.repo.findRevisionsByIds(items.map((i) => i.revisionId));
    const restored: RestoreResult["restored"] = [];
    const skipped: RestoreResult["skipped"] = [];
    for (const item of items) {
      const kind = item.itemKind as HistoryKind;
      const snap = snapshots.get(item.revisionId);
      if (!snap) continue;
      try {
        await this.permissions.require(actorUserId, { kind, id: item.itemId }, "edit");
      } catch {
        continue; // deleted since, or moved somewhere you can't edit
      }
      try {
        const revision = await this.restoreItem(kind, item.itemId, snap, actorUserId);
        if (revision !== null) restored.push({ kind, id: item.itemId, revision });
      } catch (err) {
        skipped.push({ kind, id: item.itemId, reason: isStale(err) ? "It changed again while restoring." : reasonOf(err) });
      }
    }
    return { restored, skipped };
  }

  /** One item of a version restore; null when there's nothing to do. Retries once when a save lands meanwhile. */
  private async restoreItem(kind: HistoryKind, id: string, snap: StoredContent, actorUserId: string): Promise<number | null> {
    for (let attempt = 0; ; attempt++) {
      const current = await this.current(kind, id);
      if (!current || current.revision === snap.revision) return null;
      await this.snapshots.keepCurrent(kind, current);
      try {
        return await this.write(kind, id, snap, current.revision, actorUserId);
      } catch (err) {
        if (!isStale(err) || attempt > 0) throw err;
      }
    }
  }

  /** A content save through the item's own service (permissions, revision, live event, snapshot). */
  private async write(kind: HistoryKind, id: string, snap: StoredContent, baseRevision: number, actorUserId: string): Promise<number> {
    switch (kind) {
      case "page":
        return (await this.pages.update(id, { document: snap.document, contentMd: snap.contentMd ?? "", baseRevision }, actorUserId)).revision;
      case "canvas":
        return (await this.canvases.update(id, { document: snap.document, baseRevision } as never, actorUserId)).revision;
      case "deck":
        return (await this.decks.update(id, { document: snap.document, baseRevision }, actorUserId)).revision;
    }
  }

  /** Old content needs access by membership, authorship or a per-person share, not just the link. */
  private async requireInvited(actorUserId: string, kind: HistoryKind, id: string): Promise<void> {
    try {
      await this.permissions.resolve(actorUserId, { kind, id }, { ignoreLink: true });
    } catch {
      throw Forbidden("Only people invited to this can read its older versions.");
    }
  }

  /** In memory, per API instance, like the AI limit: enough to stop runaway loops. */
  private limitRestores(userId: string): void {
    const now = Date.now();
    const recent = (this.recentRestores.get(userId) ?? []).filter((t) => now - t < HOUR);
    if (recent.length >= RESTORES_PER_HOUR) {
      throw new AppError(ErrorCode.RATE_LIMITED, "That's a lot of restores in one hour. Please try again a little later.", HttpStatus.TOO_MANY_REQUESTS);
    }
    recent.push(now);
    this.recentRestores.set(userId, recent);
  }

  /** The live item, or null when it's missing or deleted. */
  private async current(kind: HistoryKind, id: string): Promise<CurrentItem | null> {
    const row =
      kind === "page"
        ? await this.pagesRepo.findById(id)
        : kind === "canvas"
          ? await this.canvasesRepo.findById(id)
          : await this.decksRepo.findById(id);
    if (!row || row.deletedAt) return null;
    return {
      id: row.id,
      workspaceId: row.workspaceId,
      title: row.title,
      revision: row.revision,
      document: row.document,
      contentMd: "contentMd" in row ? row.contentMd : null,
      updatedAt: row.updatedAt,
    };
  }
}

const KIND_WORD: Record<HistoryKind, string> = { page: "note", canvas: "canvas", deck: "deck" };

/** Our own errors say what went wrong (e.g. a deck that no longer validates); anything else stays generic. */
function reasonOf(err: unknown): string {
  return err instanceof HttpException && err.message ? err.message : "It couldn't be saved.";
}

function contentOf(kind: HistoryKind, r: { revision: number; document: unknown; contentMd?: string | null }): ItemRevisionContent {
  return kind === "page" ? { revision: r.revision, document: r.document, contentMd: r.contentMd ?? "" } : { revision: r.revision, document: r.document };
}

function toVersion(v: ProjectVersionWithItems): ProjectVersion {
  return {
    id: v.id,
    projectId: v.projectId,
    message: v.message,
    createdAt: v.createdAt.toISOString(),
    createdBy: v.creator ? personOf(v.creator) : { id: v.createdByUserId ?? "", name: "" },
    via: asVia(v.via),
    agent: v.agent,
    items: v.items.map((i) => ({
      kind: i.itemKind as HistoryKind,
      id: i.itemId,
      title: i.title,
      revision: i.revision,
      stackId: i.stackId,
    })),
  };
}
