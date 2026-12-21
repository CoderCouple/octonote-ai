/**
 * Projects: folder-like collections, which can hold folders of their own.
 * Deleting one never deletes its contents — ON DELETE SET NULL moves them
 * back to the top level (its folders go with it).
 */
import { Injectable } from "@nestjs/common";
import type { ProjectCreate, ProjectUpdate } from "../api/v1/request/project.request";
import { ChangeEventsService } from "../common/change-events.service";
import { NotFound } from "../common/error/error-factory";
import { PermissionsService, type ResolvedAccess } from "../common/permissions.service";
import { CanvasesRepository, type CanvasSummaryRow } from "../db/repository/canvases.repository";
import { DecksRepository, type DeckSummaryRow } from "../db/repository/decks.repository";
import { FoldersRepository } from "../db/repository/folders.repository";
import { toFolder, type Folder } from "../model/folder.model";
import { ProjectsRepository } from "../db/repository/projects.repository";
import { PagesRepository, type PageSummaryRow } from "../db/repository/pages.repository";
import { StacksRepository } from "../db/repository/stacks.repository";
import { StudioRepository } from "../db/repository/studio.repository";
import { toProject, type Project } from "../model/project.model";
import { toStack, type Stack } from "../model/stack.model";
import { toStudioSummary } from "../model/studio.model";
import type { ProjectStudioItem } from "@octonote/shared";
import { WorkspacesService } from "./workspaces.service";
import { PlanLimitsService } from "../common/plan-limits.service";

const MEMBER_ROLES = ["OWNER", "ADMIN", "MEMBER"] as const;

export interface ProjectContents {
  project: Project;
  access: ResolvedAccess;
  notes: PageSummaryRow[];
  canvases: CanvasSummaryRow[];
  stacks: Stack[];
  decks: DeckSummaryRow[];
  studio: ProjectStudioItem[];
  /** All its folders, flat (parent, then position); each item carries its folderId. */
  folders: Folder[];
}

@Injectable()
export class ProjectsService {
  constructor(
    private readonly projectsRepo: ProjectsRepository,
    private readonly pagesRepo: PagesRepository,
    private readonly canvasesRepo: CanvasesRepository,
    private readonly stacksRepo: StacksRepository,
    private readonly permissions: PermissionsService,
    private readonly workspacesService: WorkspacesService,
    private readonly changeEvents: ChangeEventsService,
    private readonly planLimits: PlanLimitsService,
    private readonly decksRepo: DecksRepository,
    private readonly studioRepo: StudioRepository,
    private readonly foldersRepo: FoldersRepository,
  ) {}

  async listForWorkspace(workspaceId: string, actorUserId: string): Promise<Project[]> {
    await this.workspacesService.requireRole(actorUserId, workspaceId, [...MEMBER_ROLES]);
    const rows = await this.projectsRepo.listByWorkspace(workspaceId, actorUserId);
    return rows.map(toProject);
  }

  async getContents(projectId: string, actorUserId: string | null): Promise<ProjectContents> {
    const access = await this.permissions.require(
      actorUserId,
      { kind: "project", id: projectId },
      "view",
    );
    const row = await this.projectsRepo.findById(projectId);
    if (!row) throw NotFound("Project not found.");
    const [notes, canvases, stacks, decks, studio, folders] = await Promise.all([
      this.pagesRepo.listByProject(projectId),
      this.canvasesRepo.listByProject(projectId),
      this.stacksRepo.listByProject(projectId),
      this.decksRepo.listByProject(projectId),
      // Studio items are private to their maker until published, whatever the project's sharing.
      this.studioRepo.listByProject(projectId, actorUserId),
      this.foldersRepo.listByProject(projectId),
    ]);
    return {
      project: toProject(row),
      access,
      notes,
      canvases,
      stacks: stacks.map(toStack),
      decks,
      studio: studio.map((r) => ({ ...toStudioSummary(r), mine: r.userId === actorUserId })),
      folders: folders.map(toFolder),
    };
  }

  async create(workspaceId: string, input: ProjectCreate, actorUserId: string): Promise<Project> {
    await this.workspacesService.requireRole(actorUserId, workspaceId, [...MEMBER_ROLES]);
    await this.planLimits.assertCanCreate(workspaceId, "project");
    const row = await this.projectsRepo.insert({
      workspaceId,
      createdByUserId: actorUserId,
      name: input.name,
      icon: input.icon ?? null,
    });
    await this.changeEvents.record({
      workspaceId,
      userId: actorUserId,
      entityType: "project",
      entityId: row.id,
      action: "project.create",
      after: row,
    });
    return toProject(row);
  }

  async update(projectId: string, patch: ProjectUpdate, actorUserId: string): Promise<Project> {
    const access = await this.permissions.require(
      actorUserId,
      { kind: "project", id: projectId },
      "edit",
    );
    const updated = await this.projectsRepo.updateById(projectId, {
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.icon !== undefined ? { icon: patch.icon } : {}),
      updatedAt: new Date(),
    });
    if (!updated) throw NotFound("Project not found.");
    await this.changeEvents.record({
      workspaceId: access.workspaceId,
      userId: actorUserId,
      entityType: "project",
      entityId: projectId,
      action: "project.update",
      patch,
    });
    return toProject(updated);
  }

  async delete(projectId: string, actorUserId: string): Promise<void> {
    const access = await this.permissions.require(
      actorUserId,
      { kind: "project", id: projectId },
      "manage",
    );
    // Items leave their folders first (a folder needs its project); the folders go with the project.
    const { deleted, foldersDeleted } = await this.foldersRepo.transaction(async (tx) => {
      const foldersDeleted = await this.foldersRepo.clearProject(tx, projectId);
      return { deleted: await this.projectsRepo.hardDeleteById(projectId, tx), foldersDeleted };
    });
    if (!deleted) throw NotFound("Project not found.");
    await this.changeEvents.record({
      workspaceId: access.workspaceId,
      userId: actorUserId,
      entityType: "project",
      entityId: projectId,
      action: "project.delete",
      before: deleted,
      after: { foldersDeleted },
    });
  }
}
