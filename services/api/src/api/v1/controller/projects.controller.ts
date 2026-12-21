import { deckSummaryToDto } from "../response/deck.response";
import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Req, UseGuards } from "@nestjs/common";
import { z } from "zod";
import type { OptionalAuthRequest } from "../../../auth/optional-supabase-auth.guard";
import { OptionalSupabaseAuthGuard } from "../../../auth/optional-supabase-auth.guard";
import type { AuthenticatedRequest } from "../../../auth/supabase-auth.guard";
import { SupabaseAuthGuard } from "../../../auth/supabase-auth.guard";
import { ZodValidationPipe } from "../../../common/zod-validation.pipe";
import { ProjectsService } from "../../../service/projects.service";
import {
  ProjectCreateSchema,
  ProjectUpdateSchema,
  type ProjectCreate,
  type ProjectUpdate,
} from "../request/project.request";
import {
  projectToDto,
  type ProjectContentsDto,
  type ProjectDto,
} from "../response/project.response";
import { stackToDto } from "../response/stack.response";
import { folderToDto } from "../response/folder.response";

const IdParam = new ZodValidationPipe(z.string().min(1).max(64));

/** Projects (folders). The /notebooks paths are their old names, kept for older clients. */
@Controller()
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get(["workspaces/:workspaceId/projects", "workspaces/:workspaceId/notebooks"])
  @UseGuards(SupabaseAuthGuard)
  async list(
    @Param("workspaceId", IdParam) workspaceId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<ProjectDto[]> {
    const items = await this.projects.listForWorkspace(workspaceId, req.user.id);
    return items.map((n) => projectToDto(n));
  }

  @Post(["workspaces/:workspaceId/projects", "workspaces/:workspaceId/notebooks"])
  @UseGuards(SupabaseAuthGuard)
  async create(
    @Param("workspaceId", IdParam) workspaceId: string,
    @Body(new ZodValidationPipe(ProjectCreateSchema)) body: ProjectCreate,
    @Req() req: AuthenticatedRequest,
  ): Promise<ProjectDto> {
    return projectToDto(await this.projects.create(workspaceId, body, req.user.id), "owner");
  }

  /** Project + its folders, notes, canvases, stacks, decks and interactive components (studio items). Optional auth for link sharing. */
  @Get(["projects/:id", "notebooks/:id"])
  @UseGuards(OptionalSupabaseAuthGuard)
  async getContents(
    @Param("id", IdParam) id: string,
    @Req() req: OptionalAuthRequest,
  ): Promise<ProjectContentsDto> {
    const c = await this.projects.getContents(id, req.user?.id ?? null);
    return {
      project: projectToDto(c.project, c.access.role),
      notes: c.notes.map((n) => ({
        ...n,
        createdAt: n.createdAt.toISOString(),
        updatedAt: n.updatedAt.toISOString(),
      })),
      canvases: c.canvases.map((cv) => ({
        ...cv,
        createdAt: cv.createdAt.toISOString(),
        updatedAt: cv.updatedAt.toISOString(),
      })),
      stacks: c.stacks.map((p) => stackToDto(p)),
      decks: c.decks.map(deckSummaryToDto),
      studio: c.studio,
      folders: c.folders.map(folderToDto),
    };
  }

  @Patch(["projects/:id", "notebooks/:id"])
  @UseGuards(SupabaseAuthGuard)
  async update(
    @Param("id", IdParam) id: string,
    @Body(new ZodValidationPipe(ProjectUpdateSchema)) body: ProjectUpdate,
    @Req() req: AuthenticatedRequest,
  ): Promise<ProjectDto> {
    return projectToDto(await this.projects.update(id, body, req.user.id));
  }

  /** Contents move back to the top level and its folders go; nothing inside is deleted. */
  @Delete(["projects/:id", "notebooks/:id"])
  @HttpCode(204)
  @UseGuards(SupabaseAuthGuard)
  async delete(@Param("id", IdParam) id: string, @Req() req: AuthenticatedRequest): Promise<void> {
    await this.projects.delete(id, req.user.id);
  }
}
