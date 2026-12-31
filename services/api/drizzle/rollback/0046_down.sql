-- Undoes 0046_project_history.sql. Not in the journal: run by hand, then
-- delete the 0046 row from drizzle.__drizzle_migrations. Version history
-- (snapshots and project versions) is lost; items keep their content.
BEGIN;

DROP TABLE "project_version_items";
DROP TABLE "project_versions";
DROP TABLE "item_revisions";

COMMIT;
