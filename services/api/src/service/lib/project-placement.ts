import { Injectable } from "@nestjs/common";
import { BadRequest, NotFound } from "../../common/error/error-factory";
import { PermissionsService } from "../../common/permissions.service";
import { FoldersRepository } from "../../db/repository/folders.repository";

/** Where an item is (or should go): a project, and optionally one of its folders. */
export interface Placement {
  projectId: string | null;
  folderId: string | null;
}

/**
 * Guards putting an item into a project (same workspace + edit access on the
 * project) or into one of its folders (the folder must be in that project).
 * Folders grant nothing: access always comes from the project.
 */
@Injectable()
export class ProjectPlacement {
  constructor(
    private readonly permissions: PermissionsService,
    private readonly folders: FoldersRepository,
  ) {}

  async assertCanPlaceIn(
    projectId: string,
    workspaceId: string,
    actorUserId: string,
  ): Promise<void> {
    const access = await this.permissions.require(
      actorUserId,
      { kind: "project", id: projectId },
      "edit",
    );
    if (access.workspaceId !== workspaceId) {
      throw BadRequest("That project belongs to a different workspace.");
    }
  }

  /** As assertCanPlaceIn, and the folder must be one of that project's. */
  async assertCanPlaceInFolder(
    folderId: string,
    projectId: string,
    workspaceId: string,
    actorUserId: string,
  ): Promise<void> {
    // The project first, so a stranger learns nothing about its folders.
    await this.assertCanPlaceIn(projectId, workspaceId, actorUserId);
    const folder = await this.folders.findById(folderId);
    if (!folder) throw NotFound("Folder not found.");
    if (folder.projectId !== projectId) throw BadRequest("That folder is in a different project.");
  }

  /** Where a new item goes: a folder on its own picks its project; given both, they must agree. */
  async placeNew(
    target: { projectId?: string | null; folderId?: string | null },
    workspaceId: string,
    actorUserId: string,
  ): Promise<Placement> {
    if (target.folderId) {
      const folder = await this.folders.findById(target.folderId);
      if (!folder) throw NotFound("Folder not found.");
      const projectId = target.projectId ?? folder.projectId;
      await this.assertCanPlaceInFolder(target.folderId, projectId, workspaceId, actorUserId);
      return { projectId, folderId: target.folderId };
    }
    if (target.projectId) await this.assertCanPlaceIn(target.projectId, workspaceId, actorUserId);
    return { projectId: target.projectId ?? null, folderId: null };
  }

  /**
   * Where a moved item lands. The caller checks the item itself first:
   * `manage` when the project changes (projectChanged), else `edit`. Moving to
   * another project, or out of one, clears the folder unless a folder of the
   * new project is given; within the same project the folder is kept unless
   * `folderId` says otherwise.
   */
  async placeMove(
    current: Placement,
    target: { projectId: string | null; folderId?: string | null },
    workspaceId: string,
    actorUserId: string,
  ): Promise<Placement> {
    if (target.projectId === null) {
      if (target.folderId) throw BadRequest("A folder needs its project.");
      return { projectId: null, folderId: null };
    }
    if (target.folderId) {
      await this.assertCanPlaceInFolder(target.folderId, target.projectId, workspaceId, actorUserId);
      return { projectId: target.projectId, folderId: target.folderId };
    }
    await this.assertCanPlaceIn(target.projectId, workspaceId, actorUserId);
    const keep = target.folderId === undefined && target.projectId === current.projectId;
    return { projectId: target.projectId, folderId: keep ? current.folderId : null };
  }
}

/** True when a move changes the item's project (which needs `manage` on the item). */
export function projectChanged(current: { projectId: string | null }, target: { projectId: string | null }): boolean {
  return current.projectId !== target.projectId;
}
