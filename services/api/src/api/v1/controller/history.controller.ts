import { Body, Controller, Get, Param, Post, Req, UseGuards } from "@nestjs/common";
import { z } from "zod";
import {
  ProjectVersionCreateSchema,
  RevisionRestoreSchema,
  VersionRestoreSchema,
  type ItemRevision,
  type ItemRevisionContent,
  type ProjectVersion,
  type ProjectVersionCreate,
  type RestoreResult,
  type RevisionRestore,
  type RevisionRestoreResult,
  type VersionRestore,
} from "@octonote/shared";
import type { AuthenticatedRequest } from "../../../auth/supabase-auth.guard";
import { SupabaseAuthGuard } from "../../../auth/supabase-auth.guard";
import { ZodValidationPipe } from "../../../common/zod-validation.pipe";
import { HistoryService } from "../../../service/history.service";

const IdParam = new ZodValidationPipe(z.string().min(1).max(64));
const RevParam = new ZodValidationPipe(z.coerce.number().int().positive().max(2_000_000_000));
const RestoreBody = new ZodValidationPipe(RevisionRestoreSchema);

/**
 * Version history (see HistoryService). Signed in only; viewers can list it
 * (old content needs more than link access), editors save and restore.
 */
@Controller()
@UseGuards(SupabaseAuthGuard)
export class HistoryController {
  constructor(private readonly history: HistoryService) {}

  @Get(["projects/:id/versions", "notebooks/:id/versions"])
  listVersions(@Param("id", IdParam) id: string, @Req() req: AuthenticatedRequest): Promise<ProjectVersion[]> {
    return this.history.listVersions(id, req.user.id);
  }

  @Post(["projects/:id/versions", "notebooks/:id/versions"])
  saveVersion(
    @Param("id", IdParam) id: string,
    @Body(new ZodValidationPipe(ProjectVersionCreateSchema)) body: ProjectVersionCreate,
    @Req() req: AuthenticatedRequest,
  ): Promise<ProjectVersion> {
    return this.history.saveVersion(id, body.message, req.user.id);
  }

  @Post("versions/:id/restore")
  restore(
    @Param("id", IdParam) id: string,
    @Body(new ZodValidationPipe(VersionRestoreSchema)) body: VersionRestore,
    @Req() req: AuthenticatedRequest,
  ): Promise<RestoreResult> {
    return this.history.restore(id, body.itemIds, req.user.id);
  }

  @Post("pages/:id/revisions/:rev/restore")
  restorePageRevision(
    @Param("id", IdParam) id: string,
    @Param("rev", RevParam) rev: number,
    @Body(RestoreBody) body: RevisionRestore,
    @Req() req: AuthenticatedRequest,
  ): Promise<RevisionRestoreResult> {
    return this.history.restoreRevision("page", id, rev, body.baseRevision, req.user.id);
  }

  @Post("canvases/:id/revisions/:rev/restore")
  restoreCanvasRevision(
    @Param("id", IdParam) id: string,
    @Param("rev", RevParam) rev: number,
    @Body(RestoreBody) body: RevisionRestore,
    @Req() req: AuthenticatedRequest,
  ): Promise<RevisionRestoreResult> {
    return this.history.restoreRevision("canvas", id, rev, body.baseRevision, req.user.id);
  }

  @Post("decks/:id/revisions/:rev/restore")
  restoreDeckRevision(
    @Param("id", IdParam) id: string,
    @Param("rev", RevParam) rev: number,
    @Body(RestoreBody) body: RevisionRestore,
    @Req() req: AuthenticatedRequest,
  ): Promise<RevisionRestoreResult> {
    return this.history.restoreRevision("deck", id, rev, body.baseRevision, req.user.id);
  }

  @Get("pages/:id/revisions")
  pageRevisions(@Param("id", IdParam) id: string, @Req() req: AuthenticatedRequest): Promise<ItemRevision[]> {
    return this.history.listRevisions("page", id, req.user.id);
  }

  @Get("pages/:id/revisions/:rev")
  pageRevision(@Param("id", IdParam) id: string, @Param("rev", RevParam) rev: number, @Req() req: AuthenticatedRequest): Promise<ItemRevisionContent> {
    return this.history.getRevision("page", id, rev, req.user.id);
  }

  @Get("canvases/:id/revisions")
  canvasRevisions(@Param("id", IdParam) id: string, @Req() req: AuthenticatedRequest): Promise<ItemRevision[]> {
    return this.history.listRevisions("canvas", id, req.user.id);
  }

  @Get("canvases/:id/revisions/:rev")
  canvasRevision(@Param("id", IdParam) id: string, @Param("rev", RevParam) rev: number, @Req() req: AuthenticatedRequest): Promise<ItemRevisionContent> {
    return this.history.getRevision("canvas", id, rev, req.user.id);
  }

  @Get("decks/:id/revisions")
  deckRevisions(@Param("id", IdParam) id: string, @Req() req: AuthenticatedRequest): Promise<ItemRevision[]> {
    return this.history.listRevisions("deck", id, req.user.id);
  }

  @Get("decks/:id/revisions/:rev")
  deckRevision(@Param("id", IdParam) id: string, @Param("rev", RevParam) rev: number, @Req() req: AuthenticatedRequest): Promise<ItemRevisionContent> {
    return this.history.getRevision("deck", id, rev, req.user.id);
  }
}
