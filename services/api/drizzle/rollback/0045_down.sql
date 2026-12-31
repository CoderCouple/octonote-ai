-- Undoes 0045_item_revisions.sql. Not in the journal: run by hand, then
-- delete the 0045 row from drizzle.__drizzle_migrations. Saves stop being
-- checked for staleness; nothing else is lost.
BEGIN;

ALTER TABLE "pages" DROP COLUMN "revision";
ALTER TABLE "canvases" DROP COLUMN "revision";
ALTER TABLE "decks" DROP COLUMN "revision";

COMMIT;
