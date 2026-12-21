-- Undoes 0044_project_folders.sql. Not in the journal: run by hand, in one
-- transaction, and then delete the 0044 row from drizzle.__drizzle_migrations.
-- Items keep their project; only their place in a folder is lost.
BEGIN;

ALTER TABLE "studio_items" DROP CONSTRAINT "studio_items_folder_needs_project";
ALTER TABLE "stacks" DROP CONSTRAINT "stacks_folder_needs_project";
ALTER TABLE "pages" DROP CONSTRAINT "pages_folder_needs_project";
ALTER TABLE "decks" DROP CONSTRAINT "decks_folder_needs_project";
ALTER TABLE "canvases" DROP CONSTRAINT "canvases_folder_needs_project";

ALTER TABLE "studio_items" DROP CONSTRAINT "studio_items_folder_in_project_fk";
ALTER TABLE "stacks" DROP CONSTRAINT "stacks_folder_in_project_fk";
ALTER TABLE "pages" DROP CONSTRAINT "pages_folder_in_project_fk";
ALTER TABLE "decks" DROP CONSTRAINT "decks_folder_in_project_fk";
ALTER TABLE "canvases" DROP CONSTRAINT "canvases_folder_in_project_fk";

-- Dropping the columns drops their indexes too.
ALTER TABLE "studio_items" DROP COLUMN "folder_id";
ALTER TABLE "stacks" DROP COLUMN "folder_id";
ALTER TABLE "pages" DROP COLUMN "folder_id";
ALTER TABLE "decks" DROP COLUMN "folder_id";
ALTER TABLE "canvases" DROP COLUMN "folder_id";

DROP TABLE "folders";

COMMIT;
