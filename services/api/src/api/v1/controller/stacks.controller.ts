import { Body, Controller, Delete, Get, Param, Patch, Post, Req, UseGuards } from "@nestjs/common";
import { z } from "zod";
import type { OptionalAuthRequest } from "../../../auth/optional-supabase-auth.guard";
import { OptionalSupabaseAuthGuard } from "../../../auth/optional-supabase-auth.guard";
import type { AuthenticatedRequest } from "../../../auth/supabase-auth.guard";
import { SupabaseAuthGuard } from "../../../auth/supabase-auth.guard";
import { ZodValidationPipe } from "../../../common/zod-validation.pipe";
import { StacksService } from "../../../service/stacks.service";
import { MoveToProjectSchema, type MoveToProject } from "../request/project.request";
import {
  StackCreateSchema,
  StackUpdateSchema,
  type StackCreate,
  type StackUpdate,
} from "../request/stack.request";
import { stackToDto, type StackDto } from "../response/stack.response";

const IdParam = new ZodValidationPipe(z.string().min(1).max(64));

/** A stack plus the ids of the note + canvas it owns. */
export interface StackWithPairDto extends StackDto {
  noteId: string | null;
  canvasId: string | null;
}

@Controller()
export class StacksController {
  constructor(private readonly stacks: StacksService) {}

  @Get("workspaces/:workspaceId/stacks")
  @UseGuards(SupabaseAuthGuard)
  async list(
    @Param("workspaceId", IdParam) workspaceId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<StackDto[]> {
    const items = await this.stacks.listForWorkspace(workspaceId, req.user.id);
    return items.map((p) => stackToDto(p));
  }

  @Post("workspaces/:workspaceId/stacks")
  @UseGuards(SupabaseAuthGuard)
  async create(
    @Param("workspaceId", IdParam) workspaceId: string,
    @Body(new ZodValidationPipe(StackCreateSchema)) body: StackCreate,
    @Req() req: AuthenticatedRequest,
  ): Promise<StackWithPairDto> {
    const { stack, noteId, canvasId } = await this.stacks.create(
      workspaceId,
      body,
      req.user.id,
    );
    return { ...stackToDto(stack, "owner"), noteId, canvasId };
  }

  /** Optional auth: "anyone with the link" works for signed-out visitors. */
  @Get("stacks/:id")
  @UseGuards(OptionalSupabaseAuthGuard)
  async getOne(
    @Param("id", IdParam) id: string,
    @Req() req: OptionalAuthRequest,
  ): Promise<StackWithPairDto> {
    const { stack, noteId, canvasId, access } = await this.stacks.getOne(
      id,
      req.user?.id ?? null,
    );
    return { ...stackToDto(stack, access.role), noteId, canvasId };
  }

  @Patch("stacks/:id")
  @UseGuards(SupabaseAuthGuard)
  async update(
    @Param("id", IdParam) id: string,
    @Body(new ZodValidationPipe(StackUpdateSchema)) body: StackUpdate,
    @Req() req: AuthenticatedRequest,
  ): Promise<StackDto> {
    return stackToDto(await this.stacks.update(id, body, req.user.id));
  }

  @Post("stacks/:id/move")
  @UseGuards(SupabaseAuthGuard)
  async move(
    @Param("id", IdParam) id: string,
    @Body(new ZodValidationPipe(MoveToProjectSchema)) body: MoveToProject,
    @Req() req: AuthenticatedRequest,
  ): Promise<StackDto> {
    return stackToDto(await this.stacks.moveToProject(id, body.projectId, req.user.id, body.folderId));
  }

  @Delete("stacks/:id")
  @UseGuards(SupabaseAuthGuard)
  async archive(
    @Param("id", IdParam) id: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<StackDto> {
    return stackToDto(await this.stacks.archive(id, req.user.id));
  }
}
