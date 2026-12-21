/**
 * Folders inside a project. They only organise: a folder has no sharing,
 * publishing or link of its own, and access to everything in it comes from
 * the project. So every method checks the project (`view` to list, `edit`
 * to change), and editors of a project may arrange its folders.
 *
 * Nesting is capped at MAX_FOLDER_DEPTH levels and MAX_FOLDERS_PER_PROJECT
 * folders. Changes that depend on the tree (create, move, reorder, delete)
 * lock the project's folders first, so two at once can't make a cycle or go
 * past the limits. Deleting a folder never deletes items: its items and
 * sub-folders move up a level.
 */
import { Injectable } from "@nestjs/common";
import { MAX_FOLDER_DEPTH, MAX_FOLDERS_PER_PROJECT } from "@octonote/shared";
import type { FolderCreate, FolderMove, FolderReorder, FolderUpdate } from "../api/v1/request/folder.request";
import { ChangeEventsService } from "../common/change-events.service";
import { BadRequest, NotFound } from "../common/error/error-factory";
import { PermissionsService } from "../common/permissions.service";
import { FoldersRepository } from "../db/repository/folders.repository";
import type { FolderRow } from "../db/schemas/folders";
import { toFolder, type Folder } from "../model/folder.model";
import { WorkspacesService } from "./workspaces.service";

const MEMBER_ROLES = ["OWNER", "ADMIN", "MEMBER"] as const;

@Injectable()
export class FoldersService {
  constructor(
    private readonly foldersRepo: FoldersRepository,
    private readonly permissions: PermissionsService,
    private readonly workspacesService: WorkspacesService,
    private readonly changeEvents: ChangeEventsService,
  ) {}

  /** Every folder of the project, flat (parent, then position). Anyone who can view the project. */
  async list(projectId: string, actorUserId: string | null): Promise<Folder[]> {
    await this.permissions.require(actorUserId, { kind: "project", id: projectId }, "view");
    return (await this.foldersRepo.listByProject(projectId)).map(toFolder);
  }

  /** One folder, for anyone who can view its project (404 for everyone else). */
  async get(folderId: string, actorUserId: string | null): Promise<Folder> {
    const folder = await this.foldersRepo.findById(folderId);
    if (!folder) throw NotFound("Folder not found.");
    await this.permissions.require(actorUserId, { kind: "project", id: folder.projectId }, "view");
    return toFolder(folder);
  }

  /** Every folder in the workspace (the side menu's tree), for its members. */
  async listForWorkspace(workspaceId: string, actorUserId: string): Promise<Folder[]> {
    await this.workspacesService.requireRole(actorUserId, workspaceId, [...MEMBER_ROLES]);
    return (await this.foldersRepo.listByWorkspace(workspaceId)).map(toFolder);
  }

  async create(projectId: string, input: FolderCreate, actorUserId: string): Promise<Folder> {
    const access = await this.permissions.require(actorUserId, { kind: "project", id: projectId }, "edit");
    const parentId = input.parentId ?? null;
    const name = folderName(input.name);
    const row = await this.foldersRepo.transaction(async (tx) => {
      const all = await this.foldersRepo.lockProject(tx, projectId);
      if (all.length >= MAX_FOLDERS_PER_PROJECT) {
        throw BadRequest(`A project can hold up to ${MAX_FOLDERS_PER_PROJECT} folders.`);
      }
      if (parentId) {
        const byId = new Map(all.map((f) => [f.id, f]));
        if (!byId.has(parentId)) throw BadRequest("That folder isn't in this project.");
        if (depthOf(parentId, byId) + 1 > MAX_FOLDER_DEPTH) {
          throw BadRequest(`Folders go up to ${MAX_FOLDER_DEPTH} levels deep.`);
        }
      }
      const position = (await this.foldersRepo.maxPosition(tx, projectId, parentId)) + 1;
      return this.foldersRepo.insertIn(tx, {
        workspaceId: access.workspaceId,
        projectId,
        parentId,
        name,
        position,
        createdByUserId: actorUserId,
      });
    });
    await this.changeEvents.record({
      workspaceId: access.workspaceId,
      userId: actorUserId,
      entityType: "folder",
      entityId: row.id,
      action: "folder.create",
      after: { projectId, parentId, name: row.name },
    });
    return toFolder(row);
  }

  async rename(folderId: string, input: FolderUpdate, actorUserId: string): Promise<Folder> {
    const { folder, workspaceId } = await this.editable(folderId, actorUserId);
    const updated = await this.foldersRepo.updateById(folderId, { name: folderName(input.name), updatedAt: new Date() });
    if (!updated) throw NotFound("Folder not found.");
    await this.changeEvents.record({
      workspaceId,
      userId: actorUserId,
      entityType: "folder",
      entityId: folderId,
      action: "folder.rename",
      before: { name: folder.name },
      after: { name: updated.name },
    });
    return toFolder(updated);
  }

  /**
   * Under another folder of the same project, or to its top level (null).
   * Goes after its new siblings. Never into itself or one of its own
   * sub-folders, never past the depth limit, never to another project.
   */
  async move(folderId: string, input: FolderMove, actorUserId: string): Promise<Folder> {
    const { folder, workspaceId } = await this.editable(folderId, actorUserId);
    if (input.projectId && input.projectId !== folder.projectId) {
      throw BadRequest("Folders can't move to another project.");
    }
    const parentId = input.parentId;
    const moved = await this.foldersRepo.transaction(async (tx) => {
      const all = await this.foldersRepo.lockProject(tx, folder.projectId);
      const byId = new Map(all.map((f) => [f.id, f]));
      const current = byId.get(folderId);
      if (!current) throw NotFound("Folder not found.");
      if (parentId === current.parentId) return current;
      if (parentId) {
        if (!byId.has(parentId)) throw BadRequest("That folder isn't in this project.");
        if (parentId === folderId || descendantIds(folderId, all).has(parentId)) {
          throw BadRequest("A folder can't go inside itself.");
        }
        if (depthOf(parentId, byId) + subtreeHeight(folderId, all) > MAX_FOLDER_DEPTH) {
          throw BadRequest(`Folders go up to ${MAX_FOLDER_DEPTH} levels deep.`);
        }
      }
      const position = (await this.foldersRepo.maxPosition(tx, folder.projectId, parentId)) + 1;
      const updated = await this.foldersRepo.updateIn(tx, folderId, { parentId, position, updatedAt: new Date() });
      if (!updated) throw NotFound("Folder not found.");
      return updated;
    });
    if (moved.parentId !== folder.parentId) {
      await this.changeEvents.record({
        workspaceId,
        userId: actorUserId,
        entityType: "folder",
        entityId: folderId,
        action: "folder.move",
        before: { parentId: folder.parentId },
        after: { parentId: moved.parentId },
      });
    }
    return toFolder(moved);
  }

  /** Folders get positions 0, 1, 2… in the order given; ids not in this project are ignored. Returns the project's folders. */
  async reorder(projectId: string, input: FolderReorder, actorUserId: string): Promise<Folder[]> {
    const access = await this.permissions.require(actorUserId, { kind: "project", id: projectId }, "edit");
    const rows = await this.foldersRepo.transaction(async (tx) => {
      const all = await this.foldersRepo.lockProject(tx, projectId);
      const known = new Set(all.map((f) => f.id));
      let position = 0;
      for (const id of new Set(input.ids)) {
        if (known.has(id)) await this.foldersRepo.updateIn(tx, id, { position: position++ });
      }
      return this.foldersRepo.listByProject(projectId, tx);
    });
    await this.changeEvents.record({
      workspaceId: access.workspaceId,
      userId: actorUserId,
      entityType: "folder",
      entityId: projectId,
      action: "folder.reorder",
      patch: { ids: input.ids },
    });
    return rows.map(toFolder);
  }

  /**
   * Deletes the folder only. Its items (deleted ones too) and sub-folders
   * move up to its parent, or the project's top level, after what's there.
   */
  async delete(folderId: string, actorUserId: string): Promise<void> {
    const { folder, workspaceId } = await this.editable(folderId, actorUserId);
    const moved = await this.foldersRepo.transaction(async (tx) => {
      const all = await this.foldersRepo.lockProject(tx, folder.projectId);
      const current = all.find((f) => f.id === folderId);
      if (!current) throw NotFound("Folder not found.");
      const result = await this.foldersRepo.reparentChildren(tx, current, current.parentId);
      await this.foldersRepo.deleteIn(tx, folderId);
      return result;
    });
    await this.changeEvents.record({
      workspaceId,
      userId: actorUserId,
      entityType: "folder",
      entityId: folderId,
      action: "folder.delete",
      before: { projectId: folder.projectId, parentId: folder.parentId, name: folder.name },
      after: { foldersMovedUp: moved.folders, itemsMovedUp: moved.items },
    });
  }

  /** The folder, once the caller is known to be able to edit its project. 404 for anyone who can't see it. */
  private async editable(folderId: string, actorUserId: string): Promise<{ folder: FolderRow; workspaceId: string }> {
    const folder = await this.foldersRepo.findById(folderId);
    if (!folder) throw NotFound("Folder not found.");
    const access = await this.permissions.require(actorUserId, { kind: "project", id: folder.projectId }, "edit");
    return { folder, workspaceId: access.workspaceId };
  }
}

/** Trimmed, 1–120 characters (the request schema checks too; services are also called directly). */
function folderName(raw: string): string {
  const name = raw.trim();
  if (!name || name.length > 120) throw BadRequest("A folder's name is 1 to 120 characters.");
  return name;
}

/** 1 for a top-level folder. Stops on a cycle (which the API never makes). */
function depthOf(id: string, byId: Map<string, FolderRow>): number {
  let depth = 0;
  const seen = new Set<string>();
  let cursor = byId.get(id);
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    depth += 1;
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
  }
  return depth;
}

/** Every folder below `id`, at any depth. */
function descendantIds(id: string, all: FolderRow[]): Set<string> {
  const childrenOf = new Map<string, string[]>();
  for (const f of all) {
    if (!f.parentId) continue;
    childrenOf.set(f.parentId, [...(childrenOf.get(f.parentId) ?? []), f.id]);
  }
  const found = new Set<string>();
  const stack = [...(childrenOf.get(id) ?? [])];
  while (stack.length) {
    const next = stack.pop()!;
    if (found.has(next) || next === id) continue;
    found.add(next);
    stack.push(...(childrenOf.get(next) ?? []));
  }
  return found;
}

/** Levels in the folder's subtree, itself included (1 for a folder with no sub-folders). */
function subtreeHeight(id: string, all: FolderRow[]): number {
  const childrenOf = new Map<string, string[]>();
  for (const f of all) {
    if (!f.parentId) continue;
    childrenOf.set(f.parentId, [...(childrenOf.get(f.parentId) ?? []), f.id]);
  }
  const seen = new Set<string>();
  const height = (fid: string): number => {
    if (seen.has(fid)) return 0;
    seen.add(fid);
    return 1 + Math.max(0, ...(childrenOf.get(fid) ?? []).map(height));
  };
  return height(id);
}
