import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Req, UseGuards } from "@nestjs/common";
import { z } from "zod";
import type { OptionalAuthRequest } from "../../../auth/optional-supabase-auth.guard";
import { OptionalSupabaseAuthGuard } from "../../../auth/optional-supabase-auth.guard";
import type { AuthenticatedRequest } from "../../../auth/supabase-auth.guard";
import { SupabaseAuthGuard } from "../../../auth/supabase-auth.guard";
import { ZodValidationPipe } from "../../../common/zod-validation.pipe";
import { FoldersService } from "../../../service/folders.service";
import {
  FolderCreateSchema,
  FolderMoveSchema,
  FolderReorderSchema,
  FolderUpdateSchema,
  type FolderCreate,
  type FolderMove,
  type FolderReorder,
  type FolderUpdate,
} from "../request/folder.request";
import { folderToDto, type FolderDto } from "../response/folder.response";

const IdParam = new ZodValidationPipe(z.string().min(1).max(64));

/**
 * Folders inside projects. Flat lists (parent, then position); clients build
 * the tree with buildFolderTree from @octonote/shared. A folder has no link
 * of its own: access is always the project's.
 */
@Controller()
export class FoldersController {
  constructor(private readonly folders: FoldersService) {}

  /** Optional auth, like the project itself ("anyone with the link"). */
  @Get("projects/:id/folders")
  @UseGuards(OptionalSupabaseAuthGuard)
  async list(@Param("id", IdParam) projectId: string, @Req() req: OptionalAuthRequest): Promise<FolderDto[]> {
    return (await this.folders.list(projectId, req.user?.id ?? null)).map(folderToDto);
  }

  /** Every folder in the workspace, for its members (the side menu). */
  @Get("workspaces/:workspaceId/folders")
  @UseGuards(SupabaseAuthGuard)
  async listForWorkspace(
    @Param("workspaceId", IdParam) workspaceId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<FolderDto[]> {
    return (await this.folders.listForWorkspace(workspaceId, req.user.id)).map(folderToDto);
  }

  @Post("projects/:id/folders")
  @UseGuards(SupabaseAuthGuard)
  async create(
    @Param("id", IdParam) projectId: string,
    @Body(new ZodValidationPipe(FolderCreateSchema)) body: FolderCreate,
    @Req() req: AuthenticatedRequest,
  ): Promise<FolderDto> {
    return folderToDto(await this.folders.create(projectId, body, req.user.id));
  }

  /** Returns the project's folders in their new order. */
  @Post("projects/:id/folders/reorder")
  @UseGuards(SupabaseAuthGuard)
  async reorder(
    @Param("id", IdParam) projectId: string,
    @Body(new ZodValidationPipe(FolderReorderSchema)) body: FolderReorder,
    @Req() req: AuthenticatedRequest,
  ): Promise<FolderDto[]> {
    return (await this.folders.reorder(projectId, body, req.user.id)).map(folderToDto);
  }

  @Patch("folders/:id")
  @UseGuards(SupabaseAuthGuard)
  async rename(
    @Param("id", IdParam) id: string,
    @Body(new ZodValidationPipe(FolderUpdateSchema)) body: FolderUpdate,
    @Req() req: AuthenticatedRequest,
  ): Promise<FolderDto> {
    return folderToDto(await this.folders.rename(id, body, req.user.id));
  }

  @Post("folders/:id/move")
  @UseGuards(SupabaseAuthGuard)
  async move(
    @Param("id", IdParam) id: string,
    @Body(new ZodValidationPipe(FolderMoveSchema)) body: FolderMove,
    @Req() req: AuthenticatedRequest,
  ): Promise<FolderDto> {
    return folderToDto(await this.folders.move(id, body, req.user.id));
  }

  /** Its items and sub-folders move up a level; nothing inside is deleted. */
  @Delete("folders/:id")
  @HttpCode(204)
  @UseGuards(SupabaseAuthGuard)
  async delete(@Param("id", IdParam) id: string, @Req() req: AuthenticatedRequest): Promise<void> {
    await this.folders.delete(id, req.user.id);
  }
}
