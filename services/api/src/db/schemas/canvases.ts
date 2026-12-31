import { check, foreignKey, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { generateId } from "@octonote/shared";
import { folders } from "./folders";
import { projects } from "./projects";
import { stacks } from "./stacks";
import { sharingColumns } from "./sharing-columns";
import { users } from "./users";
import { workspaces } from "./workspaces";

/** Canvases. Standalone (stackId null, optionally in a project) or owned by a stack. */
export const canvases = pgTable(
  "canvases",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => generateId("cnv")),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    stackId: text("stack_id").references(() => stacks.id, { onDelete: "cascade" }),
    projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
    /** A folder of the same project (composite FK below); null at the top level. */
    folderId: text("folder_id"),
    createdByUserId: text("created_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    /** Octodraw `CanvasDocument` (`{ version: 1, items }`). */
    document: jsonb("document").notNull(),
    thumbnailUrl: text("thumbnail_url"),
    settings: jsonb("settings").default(sql`'{}'::jsonb`).notNull(),
    /** +1 on every content change; saves with a stale `baseRevision` get 409 STALE_REVISION. */
    revision: integer("revision").default(1).notNull(),
    ...sharingColumns(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => ({
    workspaceIdx: index("canvases_workspace_id_idx").on(table.workspaceId),
    stackIdx: index("canvases_stack_id_idx").on(table.stackId),
    projectIdx: index("canvases_project_id_idx").on(table.projectId),
    createdByIdx: index("canvases_created_by_user_id_idx").on(table.createdByUserId),
    onePerStack: uniqueIndex("canvases_one_per_stack_idx")
      .on(table.stackId)
      .where(sql`deleted_at IS NULL AND stack_id IS NOT NULL`),
    stackXorProject: check(
      "canvases_stack_xor_project",
      sql`${table.stackId} IS NULL OR ${table.projectId} IS NULL`,
    ),
    folderIdx: index("canvases_folder_id_idx").on(table.folderId),
    folderInProject: foreignKey({
      name: "canvases_folder_in_project_fk",
      columns: [table.folderId, table.projectId],
      foreignColumns: [folders.id, folders.projectId],
    }),
    folderNeedsProject: check("canvases_folder_needs_project", sql`${table.folderId} IS NULL OR ${table.projectId} IS NOT NULL`),
  }),
);
