-- Stacks and projects (2026-12-20): the side-by-side note + canvas (was
-- "projects") becomes "stacks", and the folder (was "notebooks") becomes
-- "projects". Renames only, so every row, id, grant and link survives.
-- Stored ids keep their prefixes: prj_ (and new stk_) = stack, ntb_ = project.
-- Order matters: the old projects table/columns move out of the way first.

-- 1-2. projects (side-by-side) → stacks, with its indexes and constraints.
ALTER TABLE "projects" RENAME TO "stacks";--> statement-breakpoint
ALTER TABLE "stacks" RENAME CONSTRAINT "projects_pkey" TO "stacks_pkey";--> statement-breakpoint
ALTER TABLE "stacks" RENAME CONSTRAINT "projects_public_slug_unique" TO "stacks_public_slug_unique";--> statement-breakpoint
ALTER TABLE "stacks" RENAME CONSTRAINT "projects_workspace_id_workspaces_id_fk" TO "stacks_workspace_id_workspaces_id_fk";--> statement-breakpoint
ALTER TABLE "stacks" RENAME CONSTRAINT "projects_created_by_user_id_users_id_fk" TO "stacks_created_by_user_id_users_id_fk";--> statement-breakpoint
ALTER INDEX "projects_workspace_id_idx" RENAME TO "stacks_workspace_id_idx";--> statement-breakpoint
ALTER INDEX "projects_created_by_user_id_idx" RENAME TO "stacks_created_by_user_id_idx";--> statement-breakpoint

-- 3. pages/canvases.project_id → stack_id.
ALTER TABLE "pages" DROP CONSTRAINT "pages_project_xor_notebook";--> statement-breakpoint
ALTER TABLE "canvases" DROP CONSTRAINT "canvases_project_xor_notebook";--> statement-breakpoint
ALTER TABLE "pages" RENAME COLUMN "project_id" TO "stack_id";--> statement-breakpoint
ALTER TABLE "canvases" RENAME COLUMN "project_id" TO "stack_id";--> statement-breakpoint
ALTER INDEX "pages_project_id_idx" RENAME TO "pages_stack_id_idx";--> statement-breakpoint
ALTER INDEX "pages_one_per_project_idx" RENAME TO "pages_one_per_stack_idx";--> statement-breakpoint
ALTER INDEX "canvases_project_id_idx" RENAME TO "canvases_stack_id_idx";--> statement-breakpoint
ALTER INDEX "canvases_one_per_project_idx" RENAME TO "canvases_one_per_stack_idx";--> statement-breakpoint
ALTER TABLE "pages" RENAME CONSTRAINT "pages_project_id_projects_id_fk" TO "pages_stack_id_stacks_id_fk";--> statement-breakpoint
ALTER TABLE "canvases" RENAME CONSTRAINT "canvases_project_id_projects_id_fk" TO "canvases_stack_id_stacks_id_fk";--> statement-breakpoint

-- 4. notebooks (folders) → projects.
ALTER TABLE "notebooks" RENAME TO "projects";--> statement-breakpoint
ALTER TABLE "projects" RENAME CONSTRAINT "notebooks_pkey" TO "projects_pkey";--> statement-breakpoint
ALTER TABLE "projects" RENAME CONSTRAINT "notebooks_public_slug_unique" TO "projects_public_slug_unique";--> statement-breakpoint
ALTER TABLE "projects" RENAME CONSTRAINT "notebooks_workspace_id_workspaces_id_fk" TO "projects_workspace_id_workspaces_id_fk";--> statement-breakpoint
ALTER TABLE "projects" RENAME CONSTRAINT "notebooks_created_by_user_id_users_id_fk" TO "projects_created_by_user_id_users_id_fk";--> statement-breakpoint
ALTER INDEX "notebooks_workspace_id_idx" RENAME TO "projects_workspace_id_idx";--> statement-breakpoint

-- 5. Every notebook_id → project_id.
ALTER TABLE "pages" RENAME COLUMN "notebook_id" TO "project_id";--> statement-breakpoint
ALTER INDEX "pages_notebook_id_idx" RENAME TO "pages_project_id_idx";--> statement-breakpoint
ALTER TABLE "pages" RENAME CONSTRAINT "pages_notebook_id_notebooks_id_fk" TO "pages_project_id_projects_id_fk";--> statement-breakpoint
ALTER TABLE "canvases" RENAME COLUMN "notebook_id" TO "project_id";--> statement-breakpoint
ALTER INDEX "canvases_notebook_id_idx" RENAME TO "canvases_project_id_idx";--> statement-breakpoint
ALTER TABLE "canvases" RENAME CONSTRAINT "canvases_notebook_id_notebooks_id_fk" TO "canvases_project_id_projects_id_fk";--> statement-breakpoint
ALTER TABLE "stacks" RENAME COLUMN "notebook_id" TO "project_id";--> statement-breakpoint
ALTER INDEX "projects_notebook_id_idx" RENAME TO "stacks_project_id_idx";--> statement-breakpoint
ALTER TABLE "stacks" RENAME CONSTRAINT "projects_notebook_id_notebooks_id_fk" TO "stacks_project_id_projects_id_fk";--> statement-breakpoint
ALTER TABLE "decks" RENAME COLUMN "notebook_id" TO "project_id";--> statement-breakpoint
ALTER INDEX "decks_notebook_id_idx" RENAME TO "decks_project_id_idx";--> statement-breakpoint
ALTER TABLE "decks" RENAME CONSTRAINT "decks_notebook_id_notebooks_id_fk" TO "decks_project_id_projects_id_fk";--> statement-breakpoint
ALTER TABLE "studio_items" RENAME COLUMN "notebook_id" TO "project_id";--> statement-breakpoint
ALTER INDEX "studio_items_notebook_id_idx" RENAME TO "studio_items_project_id_idx";--> statement-breakpoint
ALTER TABLE "studio_items" RENAME CONSTRAINT "studio_items_notebook_id_notebooks_id_fk" TO "studio_items_project_id_projects_id_fk";--> statement-breakpoint
ALTER TABLE "pages" ADD CONSTRAINT "pages_stack_xor_project" CHECK ("pages"."stack_id" IS NULL OR "pages"."project_id" IS NULL);--> statement-breakpoint
ALTER TABLE "canvases" ADD CONSTRAINT "canvases_stack_xor_project" CHECK ("canvases"."stack_id" IS NULL OR "canvases"."project_id" IS NULL);--> statement-breakpoint

-- 6. resource_kind: project → stack, then notebook → project.
ALTER TYPE "public"."resource_kind" RENAME VALUE 'project' TO 'stack';--> statement-breakpoint
ALTER TYPE "public"."resource_kind" RENAME VALUE 'notebook' TO 'project';--> statement-breakpoint

-- 7. What a deck was made from.
UPDATE "decks" SET "source" = jsonb_set("source", '{kind}', '"stack"') WHERE "source"->>'kind' = 'project';--> statement-breakpoint
UPDATE "decks" SET "source" = jsonb_set("source", '{kind}', '"project"') WHERE "source"->>'kind' = 'notebook';--> statement-breakpoint

-- 8. Kinds stored as text in the audit log (entity_type, "project.create"-style
--    actions, and a share's kind in its after-image).
UPDATE "change_events" SET "entity_type" = 'stack' WHERE "entity_type" = 'project';--> statement-breakpoint
UPDATE "change_events" SET "entity_type" = 'project' WHERE "entity_type" = 'notebook';--> statement-breakpoint
UPDATE "change_events" SET "action" = 'stack.' || substr("action", 9) WHERE "action" LIKE 'project.%';--> statement-breakpoint
UPDATE "change_events" SET "action" = 'project.' || substr("action", 10) WHERE "action" LIKE 'notebook.%';--> statement-breakpoint
UPDATE "change_events" SET "after" = jsonb_set("after", '{kind}', '"stack"') WHERE "entity_type" = 'resource_share' AND jsonb_typeof("after") = 'object' AND "after"->>'kind' = 'project';--> statement-breakpoint
UPDATE "change_events" SET "after" = jsonb_set("after", '{kind}', '"project"') WHERE "entity_type" = 'resource_share' AND jsonb_typeof("after") = 'object' AND "after"->>'kind' = 'notebook';--> statement-breakpoint
UPDATE "change_events" SET "before" = jsonb_set("before", '{kind}', '"stack"') WHERE "entity_type" = 'resource_share' AND jsonb_typeof("before") = 'object' AND "before"->>'kind' = 'project';--> statement-breakpoint
UPDATE "change_events" SET "before" = jsonb_set("before", '{kind}', '"project"') WHERE "entity_type" = 'resource_share' AND jsonb_typeof("before") = 'object' AND "before"->>'kind' = 'notebook';
