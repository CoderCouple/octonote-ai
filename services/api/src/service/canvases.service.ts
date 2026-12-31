/**
 * Canvases. Standalone canvases live in the workspace (optionally in a
 * project); a stack's canvas is created with the stack and can't be
 * deleted or moved on its own.
 */
import { Inject, Injectable, Optional } from "@nestjs/common";
import type { CanvasCreate, CanvasUpdate } from "../api/v1/request/canvas.request";
import { ChangeEventsService } from "../common/change-events.service";
import { BadRequest, NotFound, StaleRevision } from "../common/error/error-factory";
import { changedFields } from "./lib/changed-fields";
import { PermissionsService, type ResolvedAccess } from "../common/permissions.service";
import { CanvasesRepository, type CanvasSummaryRow } from "../db/repository/canvases.repository";
import { toCanvas, type Canvas } from "../model/canvas.model";
import { emptyOctodrawDocument, isOctodrawDocument } from "@octonote/content/server";
import { ProjectPlacement, projectChanged } from "./lib/project-placement";
import { WorkspacesService } from "./workspaces.service";
import { PlanLimitsService } from "../common/plan-limits.service";
import { RevisionSnapshotsService } from "../common/revision-snapshots.service";
import { FiguresService } from "./figures.service";
import { documentWithFigureLinks, withFigureLinks } from "./lib/figure-urls";

const MEMBER_ROLES = ["OWNER", "ADMIN", "MEMBER"] as const;

/**
 * Thumbnails render inside other people's notes (canvas-reference block), so
 * only our own storage bucket is allowed — never an arbitrary third-party URL.
 */
export function isAllowedThumbnailUrl(url: string, supabaseUrl: string | undefined): boolean {
  if (!supabaseUrl) return false;
  return url.startsWith(`${supabaseUrl.replace(/\/$/, "")}/storage/v1/object/`);
}

/**
 * The minimum every stored item needs: the editor, published pages and the
 * assistant card all read `item.id` / `item.type`, so a `null` or bare value
 * in `items` would break the canvas for everyone who opens it. Unknown types
 * are allowed (a newer editor may add some).
 */
function isCanvasItemShape(item: unknown): boolean {
  if (!item || typeof item !== "object" || Array.isArray(item)) return false;
  const { id, type } = item as { id?: unknown; type?: unknown };
  return typeof id === "string" && id.length > 0 && typeof type === "string" && type.length > 0;
}

@Injectable()
export class CanvasesService {
  constructor(
    private readonly canvasesRepo: CanvasesRepository,
    private readonly permissions: PermissionsService,
    private readonly placement: ProjectPlacement,
    private readonly workspacesService: WorkspacesService,
    private readonly changeEvents: ChangeEventsService,
    private readonly planLimits: PlanLimitsService,
    private readonly figures: FiguresService,
    /** Version history; absent in some tests. */
    @Optional() @Inject(RevisionSnapshotsService) private readonly snapshots?: RevisionSnapshotsService,
  ) {}

  /** Who can be @mentioned in the canvas's comments: people with access, names only. Editors only. */
  async people(id: string, actorUserId: string): Promise<{ id: string; name: string }[]> {
    await this.permissions.require(actorUserId, { kind: "canvas", id }, "edit");
    const people = await this.permissions.peopleWithAccess({ kind: "canvas", id });
    return people.map((p) => ({ id: p.id, name: p.name.trim() || p.email.split("@")[0]! }));
  }

  async listStandalone(workspaceId: string, actorUserId: string): Promise<CanvasSummaryRow[]> {
    await this.workspacesService.requireRole(actorUserId, workspaceId, [...MEMBER_ROLES]);
    return this.canvasesRepo.listStandalone(workspaceId);
  }

  /** For the notes `/canvas` picker: every canvas in the workspace, incl. stack canvases. */
  async listPickable(workspaceId: string, actorUserId: string): Promise<CanvasSummaryRow[]> {
    await this.workspacesService.requireRole(actorUserId, workspaceId, [...MEMBER_ROLES]);
    return this.canvasesRepo.listAllInWorkspace(workspaceId);
  }

  async getOne(
    canvasId: string,
    actorUserId: string | null,
  ): Promise<{ canvas: Canvas; access: ResolvedAccess }> {
    const access = await this.permissions.require(
      actorUserId,
      { kind: "canvas", id: canvasId },
      "view",
    );
    const row = await this.canvasesRepo.findById(canvasId);
    if (!row) throw NotFound("Canvas not found.");
    return { canvas: toCanvas(row), access };
  }

  async create(workspaceId: string, input: CanvasCreate, actorUserId: string): Promise<Canvas> {
    await this.workspacesService.requireRole(actorUserId, workspaceId, [...MEMBER_ROLES]);
    await this.planLimits.assertCanCreate(workspaceId, "canvas");
    const place = await this.placement.placeNew(input, workspaceId, actorUserId);
    const row = await this.canvasesRepo.insert({
      workspaceId,
      ...place,
      createdByUserId: actorUserId,
      title: input.title,
      document: emptyOctodrawDocument(),
    });
    await this.changeEvents.record({
      workspaceId,
      userId: actorUserId,
      entityType: "canvas",
      entityId: row.id,
      action: "canvas.create",
      after: row,
    });
    return toCanvas(row);
  }

  async update(canvasId: string, patch: CanvasUpdate, actorUserId: string): Promise<Canvas> {
    const access = await this.permissions.require(
      actorUserId,
      { kind: "canvas", id: canvasId },
      "edit",
    );
    if (
      patch.thumbnailUrl &&
      !isAllowedThumbnailUrl(patch.thumbnailUrl, process.env.SUPABASE_URL)
    ) {
      throw BadRequest("Thumbnail must be uploaded to Octonote storage.");
    }
    if (patch.document !== undefined) {
      if (!isOctodrawDocument(patch.document)) {
        throw BadRequest("Canvas document must be an octodraw document ({ version: 1, items }).");
      }
      const bad = patch.document.items.findIndex((it) => !isCanvasItemShape(it));
      if (bad !== -1) {
        throw BadRequest(`Canvas item ${bad} must be an object with a string id and type.`);
      }
    }
    const fields = {
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.document !== undefined ? { document: documentWithFigureLinks(patch.document) as never } : {}),
      ...(patch.thumbnailUrl !== undefined
        ? { thumbnailUrl: patch.thumbnailUrl && withFigureLinks(patch.thumbnailUrl) }
        : {}),
      ...(patch.settings !== undefined ? { settings: patch.settings as never } : {}),
      updatedAt: new Date(),
    };
    // Document saves are checked against the revision they were made on; the rest aren't.
    const content = patch.document !== undefined;
    const base = content ? patch.baseRevision : undefined;
    const updated = content
      ? await this.canvasesRepo.updateContent(canvasId, fields, base)
      : await this.canvasesRepo.updateById(canvasId, fields);
    if (!updated) {
      const now = base !== undefined ? await this.canvasesRepo.findById(canvasId) : null;
      if (now) throw StaleRevision("canvas", now.revision);
      throw NotFound("Canvas not found.");
    }
    if (patch.document !== undefined) {
      await this.figures.syncCanvasRows(canvasId, access.workspaceId, patch.document, actorUserId);
      await this.snapshots?.afterSave("canvas", updated, actorUserId);
    }
    await this.changeEvents.record({
      workspaceId: access.workspaceId,
      userId: actorUserId,
      entityType: "canvas",
      entityId: canvasId,
      action: "canvas.update",
      patch: { fields: changedFields(patch) },
      revision: content ? updated.revision : null,
    });
    return toCanvas(updated);
  }

  /**
   * Into or out of a project (`manage` on the canvas), or between the folders
   * of its project (`edit`). `folderId` left out: see ProjectPlacement.placeMove.
   */
  async moveToProject(
    canvasId: string,
    projectId: string | null,
    actorUserId: string,
    folderId?: string | null,
  ): Promise<Canvas> {
    const access = await this.permissions.require(
      actorUserId,
      { kind: "canvas", id: canvasId },
      "edit",
    );
    const existing = await this.canvasesRepo.findById(canvasId);
    if (!existing) throw NotFound("Canvas not found.");
    if (existing.stackId) throw BadRequest("A stack's canvas moves with its stack.");
    if (projectChanged(existing, { projectId })) this.permissions.assert(access, "manage");
    const place = await this.placement.placeMove(existing, { projectId, folderId }, access.workspaceId, actorUserId);
    const updated = await this.canvasesRepo.updateById(canvasId, {
      ...place,
      updatedAt: new Date(),
    });
    if (!updated) throw NotFound("Canvas not found.");
    await this.changeEvents.record({
      workspaceId: access.workspaceId,
      userId: actorUserId,
      entityType: "canvas",
      entityId: canvasId,
      action: "canvas.move",
      before: { projectId: existing.projectId, folderId: existing.folderId },
      after: place,
    });
    return toCanvas(updated);
  }

  async softDelete(canvasId: string, actorUserId: string): Promise<Canvas> {
    const access = await this.permissions.require(
      actorUserId,
      { kind: "canvas", id: canvasId },
      "manage",
    );
    const existing = await this.canvasesRepo.findById(canvasId);
    if (!existing) throw NotFound("Canvas not found.");
    if (existing.stackId) throw BadRequest("Delete the stack to remove its canvas.");
    const updated = await this.canvasesRepo.softDeleteById(canvasId);
    if (!updated) throw NotFound("Canvas not found.");
    await this.changeEvents.record({
      workspaceId: access.workspaceId,
      userId: actorUserId,
      entityType: "canvas",
      entityId: canvasId,
      action: "canvas.delete",
      before: { title: existing.title },
    });
    return toCanvas(updated);
  }
}
