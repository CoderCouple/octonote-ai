/**
 * Notes. Standalone notes live in the workspace (optionally in a project);
 * a stack's note is created with the stack and can't be deleted or
 * moved on its own.
 */
import { Inject, Injectable, Optional } from "@nestjs/common";
import type { PageCreate, PageUpdate } from "../api/v1/request/page.request";
import { ChangeEventsService } from "../common/change-events.service";
import { BadRequest, NotFound, StaleRevision } from "../common/error/error-factory";
import { changedFields } from "./lib/changed-fields";
import { PermissionsService, type ResolvedAccess } from "../common/permissions.service";
import { PagesRepository, type PageSummaryRow } from "../db/repository/pages.repository";
import { toPage, type Page } from "../model/page.model";
import { ProjectPlacement, projectChanged } from "./lib/project-placement";
import { documentWithFigureLinks, withFigureLinks } from "./lib/figure-urls";
import { ComposeAiService } from "./compose-ai.service";
import { FiguresService } from "./figures.service";
import { WorkspacesService } from "./workspaces.service";
import { PlanLimitsService } from "../common/plan-limits.service";
import { RevisionSnapshotsService } from "../common/revision-snapshots.service";

const MEMBER_ROLES = ["OWNER", "ADMIN", "MEMBER"] as const;

@Injectable()
export class PagesService {
  constructor(
    private readonly pagesRepo: PagesRepository,
    private readonly permissions: PermissionsService,
    private readonly placement: ProjectPlacement,
    private readonly workspacesService: WorkspacesService,
    private readonly changeEvents: ChangeEventsService,
    private readonly planLimits: PlanLimitsService,
    private readonly figures: FiguresService,
    private readonly interactive: ComposeAiService,
    /** Version history; absent in some tests. */
    @Optional() @Inject(RevisionSnapshotsService) private readonly snapshots?: RevisionSnapshotsService,
  ) {}

  async listStandalone(workspaceId: string, actorUserId: string): Promise<PageSummaryRow[]> {
    await this.workspacesService.requireRole(actorUserId, workspaceId, [...MEMBER_ROLES]);
    return this.pagesRepo.listStandalone(workspaceId);
  }

  /** Markdown of notes by id, for searching text. Callers pass only ids the person can see. */
  async markdownFor(ids: string[]): Promise<Map<string, string>> {
    const rows = await this.pagesRepo.markdownByIds(ids.slice(0, 2000));
    return new Map(rows.map((r) => [r.id, r.contentMd]));
  }

  async getOne(
    pageId: string,
    actorUserId: string | null,
  ): Promise<{ page: Page; access: ResolvedAccess }> {
    // Together: nothing is returned unless the permission check passes too.
    const [access, row] = await Promise.all([
      this.permissions.require(actorUserId, { kind: "page", id: pageId }, "view"),
      this.pagesRepo.findById(pageId),
    ]);
    if (!row) throw NotFound("Page not found.");
    return { page: toPage(row), access };
  }

  async create(workspaceId: string, input: PageCreate, actorUserId: string): Promise<Page> {
    await this.workspacesService.requireRole(actorUserId, workspaceId, [...MEMBER_ROLES]);
    await this.planLimits.assertCanCreate(workspaceId, "page");
    const place = await this.placement.placeNew(input, workspaceId, actorUserId);
    const row = await this.pagesRepo.insert({
      workspaceId,
      ...place,
      createdByUserId: actorUserId,
      title: input.title,
      document: {},
    });
    await this.changeEvents.record({
      workspaceId,
      userId: actorUserId,
      entityType: "page",
      entityId: row.id,
      action: "page.create",
      after: row,
    });
    return toPage(row);
  }

  /**
   * `interactive`: what to do with interactive blocks that don't validate.
   * Editor autosaves "demote" them to code blocks (saving never gets stuck);
   * markdown writes from the CLI and assistants "reject" with the reason.
   */
  async update(pageId: string, patch: PageUpdate, actorUserId: string, { interactive = "demote" }: { interactive?: "demote" | "reject" } = {}): Promise<Page> {
    const access = await this.permissions.require(actorUserId, { kind: "page", id: pageId }, "edit");
    const existing = await this.pagesRepo.findById(pageId);
    if (!existing) throw NotFound("Page not found.");

    // Content saves are checked against the revision they were made on; titles and settings aren't.
    const content = patch.document !== undefined || patch.contentMd !== undefined;
    const base = content ? patch.baseRevision : undefined;
    if (base !== undefined && base !== existing.revision) throw StaleRevision("note", existing.revision);

    let document = patch.document !== undefined ? documentWithFigureLinks(patch.document) : undefined;
    if (document !== undefined) {
      if (interactive === "reject") await this.interactive.assertValid(document);
      else document = await this.interactive.demoteInvalid(document);
    }
    const fields = {
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(document !== undefined ? { document: document as never } : {}),
      ...(patch.contentMd !== undefined ? { contentMd: withFigureLinks(patch.contentMd) } : {}),
      ...(patch.settings !== undefined ? { settings: patch.settings as never } : {}),
      updatedAt: new Date(),
    };
    const updated = content
      ? await this.pagesRepo.updateContent(pageId, fields, base)
      : await this.pagesRepo.updateById(pageId, fields);
    if (!updated) {
      // Saved by someone else between the check above and this write.
      const now = await this.pagesRepo.findById(pageId);
      if (now && base !== undefined) throw StaleRevision("note", now.revision);
      throw NotFound("Page not found.");
    }
    if (document !== undefined) await this.figures.syncNoteEmbeds(pageId, document, actorUserId);
    if (content) await this.snapshots?.afterSave("page", updated, actorUserId);

    // Document bodies are large and saved on every debounce; audit the fact, not the content.
    await this.changeEvents.record({
      workspaceId: access.workspaceId,
      userId: actorUserId,
      entityType: "page",
      entityId: pageId,
      action: "page.update",
      patch: { fields: changedFields(patch) },
      revision: content ? updated.revision : null,
    });
    return toPage(updated);
  }

  /**
   * Into or out of a project (`manage` on the note), or between the folders
   * of its project (`edit`). `folderId` left out: see ProjectPlacement.placeMove.
   */
  async moveToProject(
    pageId: string,
    projectId: string | null,
    actorUserId: string,
    folderId?: string | null,
  ): Promise<Page> {
    const access = await this.permissions.require(
      actorUserId,
      { kind: "page", id: pageId },
      "edit",
    );
    const existing = await this.pagesRepo.findById(pageId);
    if (!existing) throw NotFound("Page not found.");
    if (existing.stackId) throw BadRequest("A stack's note moves with its stack.");
    if (projectChanged(existing, { projectId })) this.permissions.assert(access, "manage");
    const place = await this.placement.placeMove(existing, { projectId, folderId }, access.workspaceId, actorUserId);
    const updated = await this.pagesRepo.updateById(pageId, { ...place, updatedAt: new Date() });
    if (!updated) throw NotFound("Page not found.");
    await this.changeEvents.record({
      workspaceId: access.workspaceId,
      userId: actorUserId,
      entityType: "page",
      entityId: pageId,
      action: "page.move",
      before: { projectId: existing.projectId, folderId: existing.folderId },
      after: place,
    });
    return toPage(updated);
  }

  async softDelete(pageId: string, actorUserId: string): Promise<Page> {
    const access = await this.permissions.require(
      actorUserId,
      { kind: "page", id: pageId },
      "manage",
    );
    const existing = await this.pagesRepo.findById(pageId);
    if (!existing) throw NotFound("Page not found.");
    if (existing.stackId) throw BadRequest("Delete the stack to remove its note.");
    const updated = await this.pagesRepo.softDeleteById(pageId);
    if (!updated) throw NotFound("Page not found.");
    await this.changeEvents.record({
      workspaceId: access.workspaceId,
      userId: actorUserId,
      entityType: "page",
      entityId: pageId,
      action: "page.delete",
      before: { title: existing.title },
    });
    return toPage(updated);
  }
}
