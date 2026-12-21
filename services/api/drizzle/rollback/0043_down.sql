-- Undoes 0043_stacks_and_projects.sql. Not in the journal: run by hand, in
-- one transaction, and then delete the 0043 row from drizzle.__drizzle_migrations.
-- Stacks created after 0043 keep their stk_ ids (the old code only knew prj_).
BEGIN;

-- 8. Audit-log kinds back: project → notebook first, then stack → project.
UPDATE "change_events" SET "before" = jsonb_set("before", '{kind}', '"notebook"') WHERE "entity_type" = 'resource_share' AND jsonb_typeof("before") = 'object' AND "before"->>'kind' = 'project';
UPDATE "change_events" SET "before" = jsonb_set("before", '{kind}', '"project"') WHERE "entity_type" = 'resource_share' AND jsonb_typeof("before") = 'object' AND "before"->>'kind' = 'stack';
UPDATE "change_events" SET "after" = jsonb_set("after", '{kind}', '"notebook"') WHERE "entity_type" = 'resource_share' AND jsonb_typeof("after") = 'object' AND "after"->>'kind' = 'project';
UPDATE "change_events" SET "after" = jsonb_set("after", '{kind}', '"project"') WHERE "entity_type" = 'resource_share' AND jsonb_typeof("after") = 'object' AND "after"->>'kind' = 'stack';
UPDATE "change_events" SET "action" = 'notebook.' || substr("action", 9) WHERE "action" LIKE 'project.%';
UPDATE "change_events" SET "action" = 'project.' || substr("action", 7) WHERE "action" LIKE 'stack.%';
UPDATE "change_events" SET "entity_type" = 'notebook' WHERE "entity_type" = 'project';
UPDATE "change_events" SET "entity_type" = 'project' WHERE "entity_type" = 'stack';

-- 7.
UPDATE "decks" SET "source" = jsonb_set("source", '{kind}', '"notebook"') WHERE "source"->>'kind' = 'project';
UPDATE "decks" SET "source" = jsonb_set("source", '{kind}', '"project"') WHERE "source"->>'kind' = 'stack';

-- 6.
ALTER TYPE "public"."resource_kind" RENAME VALUE 'project' TO 'notebook';
ALTER TYPE "public"."resource_kind" RENAME VALUE 'stack' TO 'project';

-- 5. project_id → notebook_id.
ALTER TABLE "pages" DROP CONSTRAINT "pages_stack_xor_project";
ALTER TABLE "canvases" DROP CONSTRAINT "canvases_stack_xor_project";
ALTER TABLE "studio_items" RENAME CONSTRAINT "studio_items_project_id_projects_id_fk" TO "studio_items_notebook_id_notebooks_id_fk";
ALTER INDEX "studio_items_project_id_idx" RENAME TO "studio_items_notebook_id_idx";
ALTER TABLE "studio_items" RENAME COLUMN "project_id" TO "notebook_id";
ALTER TABLE "decks" RENAME CONSTRAINT "decks_project_id_projects_id_fk" TO "decks_notebook_id_notebooks_id_fk";
ALTER INDEX "decks_project_id_idx" RENAME TO "decks_notebook_id_idx";
ALTER TABLE "decks" RENAME COLUMN "project_id" TO "notebook_id";
ALTER TABLE "stacks" RENAME CONSTRAINT "stacks_project_id_projects_id_fk" TO "projects_notebook_id_notebooks_id_fk";
ALTER INDEX "stacks_project_id_idx" RENAME TO "projects_notebook_id_idx";
ALTER TABLE "stacks" RENAME COLUMN "project_id" TO "notebook_id";
ALTER TABLE "canvases" RENAME CONSTRAINT "canvases_project_id_projects_id_fk" TO "canvases_notebook_id_notebooks_id_fk";
ALTER INDEX "canvases_project_id_idx" RENAME TO "canvases_notebook_id_idx";
ALTER TABLE "canvases" RENAME COLUMN "project_id" TO "notebook_id";
ALTER TABLE "pages" RENAME CONSTRAINT "pages_project_id_projects_id_fk" TO "pages_notebook_id_notebooks_id_fk";
ALTER INDEX "pages_project_id_idx" RENAME TO "pages_notebook_id_idx";
ALTER TABLE "pages" RENAME COLUMN "project_id" TO "notebook_id";

-- 4. projects (folders) → notebooks.
ALTER INDEX "projects_workspace_id_idx" RENAME TO "notebooks_workspace_id_idx";
ALTER TABLE "projects" RENAME CONSTRAINT "projects_created_by_user_id_users_id_fk" TO "notebooks_created_by_user_id_users_id_fk";
ALTER TABLE "projects" RENAME CONSTRAINT "projects_workspace_id_workspaces_id_fk" TO "notebooks_workspace_id_workspaces_id_fk";
ALTER TABLE "projects" RENAME CONSTRAINT "projects_public_slug_unique" TO "notebooks_public_slug_unique";
ALTER TABLE "projects" RENAME CONSTRAINT "projects_pkey" TO "notebooks_pkey";
ALTER TABLE "projects" RENAME TO "notebooks";

-- 3. stack_id → project_id.
ALTER TABLE "canvases" RENAME CONSTRAINT "canvases_stack_id_stacks_id_fk" TO "canvases_project_id_projects_id_fk";
ALTER TABLE "pages" RENAME CONSTRAINT "pages_stack_id_stacks_id_fk" TO "pages_project_id_projects_id_fk";
ALTER INDEX "canvases_one_per_stack_idx" RENAME TO "canvases_one_per_project_idx";
ALTER INDEX "canvases_stack_id_idx" RENAME TO "canvases_project_id_idx";
ALTER INDEX "pages_one_per_stack_idx" RENAME TO "pages_one_per_project_idx";
ALTER INDEX "pages_stack_id_idx" RENAME TO "pages_project_id_idx";
ALTER TABLE "canvases" RENAME COLUMN "stack_id" TO "project_id";
ALTER TABLE "pages" RENAME COLUMN "stack_id" TO "project_id";

-- 1-2. stacks → projects.
ALTER INDEX "stacks_created_by_user_id_idx" RENAME TO "projects_created_by_user_id_idx";
ALTER INDEX "stacks_workspace_id_idx" RENAME TO "projects_workspace_id_idx";
ALTER TABLE "stacks" RENAME CONSTRAINT "stacks_created_by_user_id_users_id_fk" TO "projects_created_by_user_id_users_id_fk";
ALTER TABLE "stacks" RENAME CONSTRAINT "stacks_workspace_id_workspaces_id_fk" TO "projects_workspace_id_workspaces_id_fk";
ALTER TABLE "stacks" RENAME CONSTRAINT "stacks_public_slug_unique" TO "projects_public_slug_unique";
ALTER TABLE "stacks" RENAME CONSTRAINT "stacks_pkey" TO "projects_pkey";
ALTER TABLE "stacks" RENAME TO "projects";

ALTER TABLE "pages" ADD CONSTRAINT "pages_project_xor_notebook" CHECK ("pages"."project_id" IS NULL OR "pages"."notebook_id" IS NULL);
ALTER TABLE "canvases" ADD CONSTRAINT "canvases_project_xor_notebook" CHECK ("canvases"."project_id" IS NULL OR "canvases"."notebook_id" IS NULL);

COMMIT;
