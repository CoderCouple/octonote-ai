import { check, foreignKey, index, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { generateId } from "@octonote/shared";
import { folders } from "./folders";
import { projects } from "./projects";
import { sharingColumns } from "./sharing-columns";
import { users } from "./users";
import { workspaces } from "./workspaces";

/** An eraser-style file: exactly one note (page) and one canvas, owned by the stack. */
export const stacks = pgTable(
  "stacks",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => generateId("stk")),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
    /** A folder of the same project (composite FK below); null at the top level. */
    folderId: text("folder_id"),
    // RESTRICT: a user can't be deleted while they still own content.
    createdByUserId: text("created_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    description: text("description"),
    icon: text("icon"),
    settings: jsonb("settings").default(sql`'{}'::jsonb`).notNull(),
    ...sharingColumns(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (table) => ({
    workspaceIdx: index("stacks_workspace_id_idx").on(table.workspaceId),
    projectIdx: index("stacks_project_id_idx").on(table.projectId),
    createdByIdx: index("stacks_created_by_user_id_idx").on(table.createdByUserId),
    folderIdx: index("stacks_folder_id_idx").on(table.folderId),
    folderInProject: foreignKey({
      name: "stacks_folder_in_project_fk",
      columns: [table.folderId, table.projectId],
      foreignColumns: [folders.id, folders.projectId],
    }),
    folderNeedsProject: check("stacks_folder_needs_project", sql`${table.folderId} IS NULL OR ${table.projectId} IS NOT NULL`),
  }),
);
