/**
 * Version history: an item's revisions (snapshots kept by
 * RevisionSnapshotsService as it's saved) and project versions (the revision
 * every item of a project was at, with a message), which can be restored.
 *
 * Every read checks `view` and every write `edit` through PermissionsService,
 * on the item or the project. Restoring is a normal content save through the
 * item's own service, so its revision goes up, its live event fires and it
 * shows in history like any other save.
 */
import { Injectable } from "@nestjs/common";
import type { HistoryKind, HistoryVia, ItemRevision, ItemRevisionContent, ProjectVersion, RestoreResult } from "@octonote/shared";
import { ChangeEventsService } from "../common/change-events.service";
import { BadRequest, NotFound } from "../common/error/error-factory";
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
const VERSIONS_LIST_MAX = 200;

const VIAS: readonly HistoryVia[] = ["web", "cli", "mcp", "mobile"];
const asVia = (v: string): HistoryVia => (VIAS.includes(v as HistoryVia) ? (v as HistoryVia) : "web");

/** Names only, never emails: falls back to the start of the address when there's no name. */
const personOf = (p: { id: string; name: string; email: string }) => ({
  id: p.id,
  name: p.name.trim() || p.email.split("@")[0] || "",
});

interface CurrentItem extends SnapshotSource {
  title: string;
  updatedAt: Date;
}

@Injectable()
export class HistoryService {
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
    await this.permissions.require(actorUserId, { kind, id }, "view");
    const current = await this.current(kind, id);
    if (!current) throw NotFound("Not found.");
    if (revision === current.revision) return contentOf(kind, current);
    const row = await this.repo.findRevision(id, revision);
    if (!row) throw NotFound("That revision isn't kept.");
    return contentOf(kind, { revision: row.revision, document: row.document, contentMd: row.contentMd });
  }

  // ---- project versions ----------------------------------------------------

  async listVersions(projectId: string, actorUserId: string): Promise<ProjectVersion[]> {
    await this.permissions.require(actorUserId, { kind: "project", id: projectId }, "view");
    return (await this.repo.listVersions(projectId, VERSIONS_LIST_MAX)).map(toVersion);
  }

  /** Records the current revision of every item in the project, keeping a snapshot of each. */
  async saveVersion(projectId: string, message: string, actorUserId: string): Promise<ProjectVersion> {
    const access = await this.permissions.require(actorUserId, { kind: "project", id: projectId }, "edit");
    const items = await this.repo.projectItems(projectId);
    const latest = await this.repo.latestRevisions(items.map((i) => i.id));
    const recorded: { item: (typeof items)[number]; revisionId: string; revision: number }[] = [];
    for (const item of items) {
      const stored = latest.get(item.id);
      if (stored && stored.revision === item.revision) {
        if (!stored.kept) await this.repo.updateRevision(stored.id, { kept: true });
        recorded.push({ item, revisionId: stored.id, revision: item.revision });
        continue;
      }
      // Not snapshotted yet (unchanged since history began): read its content now.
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
   * revision are skipped. Each item's current content is kept first.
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
    const snapshots = await this.repo.findRevisionsByIds(items.map((i) => i.revisionId));
    const restored: RestoreResult["restored"] = [];
    for (const item of items) {
      const kind = item.itemKind as HistoryKind;
      const snap = snapshots.get(item.revisionId);
      if (!snap) continue;
      try {
        await this.permissions.require(actorUserId, { kind, id: item.itemId }, "edit");
      } catch {
        continue; // deleted since, or moved somewhere you can't edit
      }
      const current = await this.current(kind, item.itemId);
      if (!current || current.revision === snap.revision) continue;
      await this.snapshots.keepCurrent(kind, current);
      const revision = await this.write(kind, item.itemId, snap, current.revision, actorUserId);
      restored.push({ kind, id: item.itemId, revision });
    }
    return { restored };
  }

  /** A content save through the item's own service (permissions, revision, live event, snapshot). */
  private async write(
    kind: HistoryKind,
    id: string,
    snap: { document: unknown; contentMd: string | null },
    baseRevision: number,
    actorUserId: string,
  ): Promise<number> {
    switch (kind) {
      case "page":
        return (await this.pages.update(id, { document: snap.document, contentMd: snap.contentMd ?? "", baseRevision }, actorUserId)).revision;
      case "canvas":
        return (await this.canvases.update(id, { document: snap.document, baseRevision } as never, actorUserId)).revision;
      case "deck":
        return (await this.decks.update(id, { document: snap.document, baseRevision }, actorUserId)).revision;
    }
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
