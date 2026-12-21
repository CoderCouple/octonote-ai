-- Folders inside projects (2026-12-21): they organise one project's items and
-- nest up to 10 levels. Organisation only: folders are never shared or
-- published; items keep following their project's access.
-- Composite FKs (folder_id, project_id) / (parent_id, project_id) keep an
-- item's folder, and a folder's parent, in the same project.
CREATE TABLE "folders" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"project_id" text NOT NULL,
	"parent_id" text,
	"name" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_by_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "folders_id_project_id_unique" UNIQUE("id","project_id"),
	CONSTRAINT "folders_name_length" CHECK (char_length("folders"."name") BETWEEN 1 AND 120)
);
--> statement-breakpoint
ALTER TABLE "canvases" ADD COLUMN "folder_id" text;--> statement-breakpoint
ALTER TABLE "decks" ADD COLUMN "folder_id" text;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "folder_id" text;--> statement-breakpoint
ALTER TABLE "stacks" ADD COLUMN "folder_id" text;--> statement-breakpoint
ALTER TABLE "studio_items" ADD COLUMN "folder_id" text;--> statement-breakpoint
ALTER TABLE "folders" ADD CONSTRAINT "folders_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "folders" ADD CONSTRAINT "folders_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "folders" ADD CONSTRAINT "folders_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "folders" ADD CONSTRAINT "folders_parent_in_project_fk" FOREIGN KEY ("parent_id","project_id") REFERENCES "public"."folders"("id","project_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "folders_project_parent_position_idx" ON "folders" USING btree ("project_id","parent_id","position");--> statement-breakpoint
CREATE INDEX "folders_workspace_id_idx" ON "folders" USING btree ("workspace_id");--> statement-breakpoint
ALTER TABLE "canvases" ADD CONSTRAINT "canvases_folder_in_project_fk" FOREIGN KEY ("folder_id","project_id") REFERENCES "public"."folders"("id","project_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decks" ADD CONSTRAINT "decks_folder_in_project_fk" FOREIGN KEY ("folder_id","project_id") REFERENCES "public"."folders"("id","project_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pages" ADD CONSTRAINT "pages_folder_in_project_fk" FOREIGN KEY ("folder_id","project_id") REFERENCES "public"."folders"("id","project_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stacks" ADD CONSTRAINT "stacks_folder_in_project_fk" FOREIGN KEY ("folder_id","project_id") REFERENCES "public"."folders"("id","project_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_items" ADD CONSTRAINT "studio_items_folder_in_project_fk" FOREIGN KEY ("folder_id","project_id") REFERENCES "public"."folders"("id","project_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "canvases_folder_id_idx" ON "canvases" USING btree ("folder_id");--> statement-breakpoint
CREATE INDEX "decks_folder_id_idx" ON "decks" USING btree ("folder_id");--> statement-breakpoint
CREATE INDEX "pages_folder_id_idx" ON "pages" USING btree ("folder_id");--> statement-breakpoint
CREATE INDEX "stacks_folder_id_idx" ON "stacks" USING btree ("folder_id");--> statement-breakpoint
CREATE INDEX "studio_items_folder_id_idx" ON "studio_items" USING btree ("folder_id");--> statement-breakpoint
ALTER TABLE "canvases" ADD CONSTRAINT "canvases_folder_needs_project" CHECK ("canvases"."folder_id" IS NULL OR "canvases"."project_id" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "decks" ADD CONSTRAINT "decks_folder_needs_project" CHECK ("decks"."folder_id" IS NULL OR "decks"."project_id" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "pages" ADD CONSTRAINT "pages_folder_needs_project" CHECK ("pages"."folder_id" IS NULL OR "pages"."project_id" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "stacks" ADD CONSTRAINT "stacks_folder_needs_project" CHECK ("stacks"."folder_id" IS NULL OR "stacks"."project_id" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "studio_items" ADD CONSTRAINT "studio_items_folder_needs_project" CHECK ("studio_items"."folder_id" IS NULL OR "studio_items"."project_id" IS NOT NULL);--> statement-breakpoint
-- Like every public table: only services/api reads it (see 0003).
ALTER TABLE "folders" ENABLE ROW LEVEL SECURITY;
