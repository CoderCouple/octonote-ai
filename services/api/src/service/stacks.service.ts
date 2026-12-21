/**
 * Stacks: eraser-style files that own exactly one note and one canvas.
 * The pair is created with the stack, renamed with it (unless the user
 * retitled a child), and soft-deleted when the stack is archived.
 */
import { Injectable } from "@nestjs/common";
import type { StackCreate, StackUpdate } from "../api/v1/request/stack.request";
import { ChangeEventsService } from "../common/change-events.service";
import { NotFound } from "../common/error/error-factory";
import { PermissionsService, type ResolvedAccess } from "../common/permissions.service";
import { CanvasesRepository } from "../db/repository/canvases.repository";
import { PagesRepository } from "../db/repository/pages.repository";
import { StacksRepository } from "../db/repository/stacks.repository";
import { toStack, type Stack } from "../model/stack.model";
import { emptyOctodrawDocument } from "@octonote/content/server";
import { ProjectPlacement, projectChanged } from "./lib/project-placement";
import { expectedChildTitle, isAutoTitle } from "./lib/stack-child-naming";
import { WorkspacesService } from "./workspaces.service";
import { PlanLimitsService } from "../common/plan-limits.service";

const MEMBER_ROLES = ["OWNER", "ADMIN", "MEMBER"] as const;

export interface StackWithPair {
  stack: Stack;
  noteId: string | null;
  canvasId: string | null;
  access: ResolvedAccess;
}

@Injectable()
export class StacksService {
  constructor(
    private readonly stacksRepo: StacksRepository,
    private readonly pagesRepo: PagesRepository,
    private readonly canvasesRepo: CanvasesRepository,
    private readonly permissions: PermissionsService,
    private readonly placement: ProjectPlacement,
    private readonly workspacesService: WorkspacesService,
    private readonly changeEvents: ChangeEventsService,
    private readonly planLimits: PlanLimitsService,
  ) {}

  async listForWorkspace(workspaceId: string, actorUserId: string): Promise<Stack[]> {
    await this.workspacesService.requireRole(actorUserId, workspaceId, [...MEMBER_ROLES]);
    const rows = await this.stacksRepo.listByWorkspace(workspaceId);
    return rows.map(toStack);
  }

  async getOne(stackId: string, actorUserId: string | null): Promise<StackWithPair> {
    const access = await this.permissions.require(
      actorUserId,
      { kind: "stack", id: stackId },
      "view",
    );
    const row = await this.stacksRepo.findById(stackId);
    if (!row) throw NotFound("Stack not found.");
    const [page, canvas] = await Promise.all([
      this.pagesRepo.findActiveByStack(stackId),
      this.canvasesRepo.findActiveByStack(stackId),
    ]);
    return {
      stack: toStack(row),
      noteId: page?.id ?? null,
      canvasId: canvas?.id ?? null,
      access,
    };
  }

  async create(
    workspaceId: string,
    input: StackCreate,
    actorUserId: string,
  ): Promise<{ stack: Stack; noteId: string; canvasId: string }> {
    await this.workspacesService.requireRole(actorUserId, workspaceId, [...MEMBER_ROLES]);
    await this.planLimits.assertCanCreate(workspaceId, "stack");
    const place = await this.placement.placeNew(input, workspaceId, actorUserId);
    const { stack, page, canvas } = await this.stacksRepo.insertWithPair({
      stack: {
        workspaceId,
        ...place,
        createdByUserId: actorUserId,
        name: input.name,
        description: input.description ?? null,
        icon: input.icon ?? null,
      },
      noteTitle: expectedChildTitle(input.name, "Note"),
      canvasTitle: expectedChildTitle(input.name, "Canvas"),
      canvasDocument: emptyOctodrawDocument(),
    });
    await this.changeEvents.record({
      workspaceId,
      userId: actorUserId,
      entityType: "stack",
      entityId: stack.id,
      action: "stack.create",
      after: { stack, noteId: page.id, canvasId: canvas.id },
    });
    return { stack: toStack(stack), noteId: page.id, canvasId: canvas.id };
  }

  async update(stackId: string, patch: StackUpdate, actorUserId: string): Promise<Stack> {
    const access = await this.permissions.require(
      actorUserId,
      { kind: "stack", id: stackId },
      "edit",
    );
    const existing = await this.stacksRepo.findById(stackId);
    if (!existing) throw NotFound("Stack not found.");

    const updated = await this.stacksRepo.updateById(stackId, {
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.icon !== undefined ? { icon: patch.icon } : {}),
      ...(patch.settings !== undefined ? { settings: patch.settings as never } : {}),
      updatedAt: new Date(),
    });
    if (!updated) throw NotFound("Stack not found.");

    if (patch.name !== undefined && patch.name !== existing.name) {
      await this.cascadeRename(stackId, existing.name, patch.name);
    }

    await this.changeEvents.record({
      workspaceId: access.workspaceId,
      userId: actorUserId,
      entityType: "stack",
      entityId: stackId,
      action: "stack.update",
      before: existing,
      after: updated,
      patch,
    });
    return toStack(updated);
  }

  /**
   * Into or out of a project (`manage` on the stack), or between the folders
   * of its project (`edit`). `folderId` left out: see ProjectPlacement.placeMove.
   * Its note and canvas stay with it (they're never in a folder themselves).
   */
  async moveToProject(
    stackId: string,
    projectId: string | null,
    actorUserId: string,
    folderId?: string | null,
  ): Promise<Stack> {
    const access = await this.permissions.require(
      actorUserId,
      { kind: "stack", id: stackId },
      "edit",
    );
    const existing = await this.stacksRepo.findById(stackId);
    if (!existing) throw NotFound("Stack not found.");
    if (projectChanged(existing, { projectId })) this.permissions.assert(access, "manage");
    const place = await this.placement.placeMove(existing, { projectId, folderId }, access.workspaceId, actorUserId);
    const updated = await this.stacksRepo.updateById(stackId, {
      ...place,
      updatedAt: new Date(),
    });
    if (!updated) throw NotFound("Stack not found.");
    await this.changeEvents.record({
      workspaceId: access.workspaceId,
      userId: actorUserId,
      entityType: "stack",
      entityId: stackId,
      action: "stack.move",
      before: { projectId: existing.projectId, folderId: existing.folderId },
      after: place,
    });
    return toStack(updated);
  }

  /** Children whose title still matches the old auto-title follow the rename; hand-edited ones stay. */
  private async cascadeRename(stackId: string, oldName: string, newName: string) {
    const [page, canvas] = await Promise.all([
      this.pagesRepo.findActiveByStack(stackId),
      this.canvasesRepo.findActiveByStack(stackId),
    ]);
    const now = new Date();
    if (page && isAutoTitle(page.title, oldName, "Note")) {
      await this.pagesRepo.updateById(page.id, {
        title: expectedChildTitle(newName, "Note"),
        updatedAt: now,
      });
    }
    if (canvas && isAutoTitle(canvas.title, oldName, "Canvas")) {
      await this.canvasesRepo.updateById(canvas.id, {
        title: expectedChildTitle(newName, "Canvas"),
        updatedAt: now,
      });
    }
  }

  /** Soft archive; the stack's note + canvas are soft-deleted with it. */
  async archive(stackId: string, actorUserId: string): Promise<Stack> {
    const access = await this.permissions.require(
      actorUserId,
      { kind: "stack", id: stackId },
      "manage",
    );
    const existing = await this.stacksRepo.findById(stackId);
    if (!existing) throw NotFound("Stack not found.");
    const [page, canvas] = await Promise.all([
      this.pagesRepo.findActiveByStack(stackId),
      this.canvasesRepo.findActiveByStack(stackId),
    ]);
    if (page) await this.pagesRepo.softDeleteById(page.id);
    if (canvas) await this.canvasesRepo.softDeleteById(canvas.id);
    const updated = await this.stacksRepo.archiveById(stackId);
    if (!updated) throw NotFound("Stack not found.");

    await this.changeEvents.record({
      workspaceId: access.workspaceId,
      userId: actorUserId,
      entityType: "stack",
      entityId: stackId,
      action: "stack.archive",
      before: existing,
      after: { archivedAt: updated.archivedAt, noteId: page?.id, canvasId: canvas?.id },
    });
    return toStack(updated);
  }
}
