import { generateId } from "@octonote/shared";
import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { projects } from "./projects";
import { users } from "./users";
import { workspaces } from "./workspaces";

/**
 * Snapshots of a note's, canvas's or deck's content (version history).
 * Saves within 5 minutes of a snapshot's `windowStartedAt` by the same person
 * from the same place update it in place, so the newest row is always the
 * item's current content and each row is the last state of its window.
 * `kept` rows (used by a project version, or taken before a restore) are
 * never written over. At most 200 per item; the oldest go first, never ones
 * a version uses. `itemId` has no foreign key (three tables); rows go with
 * the workspace.
 */
export const itemRevisions = pgTable(
  "item_revisions",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => generateId("irv")),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    itemKind: text("item_kind").notNull(),
    itemId: text("item_id").notNull(),
    revision: integer("revision").notNull(),
    document: jsonb("document").notNull(),
    /** Notes only. */
    contentMd: text("content_md"),
    savedByUserId: text("saved_by_user_id").references(() => users.id, { onDelete: "set null" }),
    /** web | cli | mcp | mobile */
    via: text("via").notNull().default("web"),
    agent: text("agent"),
    windowStartedAt: timestamp("window_started_at", { withTimezone: true }).defaultNow().notNull(),
    savedAt: timestamp("saved_at", { withTimezone: true }).defaultNow().notNull(),
    kept: boolean("kept").notNull().default(false),
  },
  (table) => ({
    itemRevision: uniqueIndex("item_revisions_item_revision_idx").on(table.itemId, table.revision),
    kind: check("item_revisions_kind", sql`${table.itemKind} in ('page', 'canvas', 'deck')`),
  }),
);

/** A saved version of a project: a message and the revision each of its items was at. */
export const projectVersions = pgTable(
  "project_versions",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => generateId("ver")),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    message: text("message").notNull(),
    createdByUserId: text("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
    via: text("via").notNull().default("web"),
    agent: text("agent"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    projectIdx: index("project_versions_project_idx").on(table.projectId, table.createdAt),
  }),
);

/** One item of a project version; `revisionId` is the snapshot holding its content. */
export const projectVersionItems = pgTable(
  "project_version_items",
  {
    versionId: text("version_id")
      .notNull()
      .references(() => projectVersions.id, { onDelete: "cascade" }),
    itemKind: text("item_kind").notNull(),
    itemId: text("item_id").notNull(),
    /** Set for a stack's note and canvas. */
    stackId: text("stack_id"),
    title: text("title").notNull(),
    revision: integer("revision").notNull(),
    revisionId: text("revision_id")
      .notNull()
      .references(() => itemRevisions.id, { onDelete: "cascade" }),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.versionId, table.itemId] }),
    revisionIdx: index("project_version_items_revision_idx").on(table.revisionId),
  }),
);
