import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Req, UseGuards } from "@nestjs/common";
import { z } from "zod";
import type { OptionalAuthRequest } from "../../../auth/optional-supabase-auth.guard";
import { OptionalSupabaseAuthGuard } from "../../../auth/optional-supabase-auth.guard";
import type { AuthenticatedRequest } from "../../../auth/supabase-auth.guard";
import { SupabaseAuthGuard } from "../../../auth/supabase-auth.guard";
import { ZodValidationPipe } from "../../../common/zod-validation.pipe";
import type { CanvasSummaryRow } from "../../../db/repository/canvases.repository";
import { CanvasDiagramService } from "../../../service/canvas-diagram.service";
import { CanvasesService } from "../../../service/canvases.service";
import { DIAGRAM_SYNTAX } from "../../../service/lib/diagram-syntax";
import {
  CanvasDiagramSchema,
  CanvasMermaidSchema,
  type CanvasDiagram,
  type CanvasMermaid,
  CanvasCreateSchema,
  CanvasUpdateSchema,
  type CanvasCreate,
  type CanvasUpdate,
} from "../request/canvas.request";
import { MoveToNotebookSchema, type MoveToNotebook } from "../request/notebook.request";
import { canvasToDto, type CanvasDto, type CanvasSummaryDto } from "../response/canvas.response";

const IdParam = new ZodValidationPipe(z.string().min(1).max(64));

function summaryToDto(r: CanvasSummaryRow): CanvasSummaryDto {
  return { ...r, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString() };
}

@Controller()
export class CanvasesController {
  constructor(
    private readonly canvases: CanvasesService,
    private readonly diagrams: CanvasDiagramService,
  ) {}

  /** Standalone canvases (not owned by a project), each with its notebookId. */
  @Get("workspaces/:workspaceId/canvases")
  @UseGuards(SupabaseAuthGuard)
  async list(
    @Param("workspaceId", IdParam) workspaceId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<CanvasSummaryDto[]> {
    return (await this.canvases.listStandalone(workspaceId, req.user.id)).map(summaryToDto);
  }

  /** Every canvas incl. project-owned ones, for the notes `/canvas` picker. */
  @Get("workspaces/:workspaceId/canvases/pickable")
  @UseGuards(SupabaseAuthGuard)
  async listPickable(
    @Param("workspaceId", IdParam) workspaceId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<CanvasSummaryDto[]> {
    return (await this.canvases.listPickable(workspaceId, req.user.id)).map(summaryToDto);
  }

  @Post("workspaces/:workspaceId/canvases")
  @UseGuards(SupabaseAuthGuard)
  async create(
    @Param("workspaceId", IdParam) workspaceId: string,
    @Body(new ZodValidationPipe(CanvasCreateSchema)) body: CanvasCreate,
    @Req() req: AuthenticatedRequest,
  ): Promise<CanvasDto> {
    // With `diagram` or `mermaid` (CLI / agents) the canvas starts drawn.
    const canvas = body.diagram || body.mermaid
      ? await this.diagrams.create(workspaceId, body, req.user.id)
      : await this.canvases.create(workspaceId, body, req.user.id);
    return canvasToDto(canvas, "owner");
  }

  /** Redraw as one figure from octodraw diagram code (replaces the canvas content). */
  @Put("canvases/:id/diagram")
  @UseGuards(SupabaseAuthGuard)
  async redrawDiagram(
    @Param("id", IdParam) id: string,
    @Body(new ZodValidationPipe(CanvasDiagramSchema)) body: CanvasDiagram,
    @Req() req: AuthenticatedRequest,
  ): Promise<CanvasDto> {
    return canvasToDto(await this.diagrams.replaceWithDiagram(id, body.diagram, body.title, req.user.id));
  }

  /** The octodraw diagram language, for agents writing `diagram` (no sign-in needed). */
  @Get("diagram-syntax")
  diagramSyntax(): { syntax: string } {
    return { syntax: DIAGRAM_SYNTAX };
  }

  /** Redraw from a mermaid flowchart or class diagram (replaces the canvas content). */
  @Put("canvases/:id/mermaid")
  @UseGuards(SupabaseAuthGuard)
  async redraw(
    @Param("id", IdParam) id: string,
    @Body(new ZodValidationPipe(CanvasMermaidSchema)) body: CanvasMermaid,
    @Req() req: AuthenticatedRequest,
  ): Promise<CanvasDto> {
    return canvasToDto(await this.diagrams.replace(id, body.mermaid, body.title, req.user.id));
  }

  /** Optional auth: "anyone with the link" works for signed-out visitors. */
  @Get("canvases/:id")
  @UseGuards(OptionalSupabaseAuthGuard)
  async getOne(
    @Param("id", IdParam) id: string,
    @Req() req: OptionalAuthRequest,
  ): Promise<CanvasDto> {
    const { canvas, access } = await this.canvases.getOne(id, req.user?.id ?? null);
    return canvasToDto(canvas, access.role);
  }

  /** Title + thumbnail only, for the notes `canvasReference` block. */
  @Get("canvases/:id/summary")
  @UseGuards(OptionalSupabaseAuthGuard)
  async getSummary(
    @Param("id", IdParam) id: string,
    @Req() req: OptionalAuthRequest,
  ): Promise<{ id: string; title: string; thumbnailUrl: string | null; projectId: string | null }> {
    const { canvas } = await this.canvases.getOne(id, req.user?.id ?? null);
    return {
      id: canvas.id,
      title: canvas.title,
      thumbnailUrl: canvas.thumbnailUrl,
      projectId: canvas.projectId,
    };
  }

  /** People who can be @mentioned in the canvas's comments (id + name, no emails). */
  @Get("canvases/:id/people")
  @UseGuards(SupabaseAuthGuard)
  async people(@Param("id", IdParam) id: string, @Req() req: AuthenticatedRequest): Promise<{ id: string; name: string }[]> {
    return this.canvases.people(id, req.user.id);
  }

  @Patch("canvases/:id")
  @UseGuards(SupabaseAuthGuard)
  async update(
    @Param("id", IdParam) id: string,
    @Body(new ZodValidationPipe(CanvasUpdateSchema)) body: CanvasUpdate,
    @Req() req: AuthenticatedRequest,
  ): Promise<CanvasDto> {
    return canvasToDto(await this.canvases.update(id, body, req.user.id));
  }

  @Post("canvases/:id/move")
  @UseGuards(SupabaseAuthGuard)
  async move(
    @Param("id", IdParam) id: string,
    @Body(new ZodValidationPipe(MoveToNotebookSchema)) body: MoveToNotebook,
    @Req() req: AuthenticatedRequest,
  ): Promise<CanvasDto> {
    return canvasToDto(await this.canvases.moveToNotebook(id, body.notebookId, req.user.id));
  }

  @Delete("canvases/:id")
  @UseGuards(SupabaseAuthGuard)
  async softDelete(
    @Param("id", IdParam) id: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<CanvasDto> {
    return canvasToDto(await this.canvases.softDelete(id, req.user.id));
  }
}
