import { check, foreignKey, index, integer, pgTable, text, timestamp, unique } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { generateId } from "@octonote/shared";
import { projects } from "./projects";
import { users } from "./users";
import { workspaces } from "./workspaces";

/**
 * Folders inside one project (2026-12-21). Organisation only: no sharing,
 * publishing or link of their own; items follow their project's access.
 *
 * `(id, project_id)` is unique so children can reference a folder *together
 * with its project*: a sub-folder's parent, and an item's folder, are always
 * in the same project (composite FKs, NO ACTION). Deleting a project cascades
 * to its folders; the API clears items' folder_id first. Deleting one folder
 * is done by the API, which first moves its contents up a level.
 */
export const folders = pgTable(
  "folders",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => generateId("fld")),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    parentId: text("parent_id"),
    name: text("name").notNull(),
    position: integer("position").notNull().default(0),
    createdByUserId: text("created_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    idProject: unique("folders_id_project_id_unique").on(table.id, table.projectId),
    parentInProject: foreignKey({
      name: "folders_parent_in_project_fk",
      columns: [table.parentId, table.projectId],
      foreignColumns: [table.id, table.projectId],
    }),
    siblingsIdx: index("folders_project_parent_position_idx").on(table.projectId, table.parentId, table.position),
    workspaceIdx: index("folders_workspace_id_idx").on(table.workspaceId),
    nameLength: check("folders_name_length", sql`char_length(${table.name}) BETWEEN 1 AND 120`),
  }),
);

export type FolderRow = typeof folders.$inferSelect;
