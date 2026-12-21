ALTER TABLE "studio_items" ADD COLUMN "notebook_id" text;--> statement-breakpoint
ALTER TABLE "studio_items" ADD CONSTRAINT "studio_items_notebook_id_notebooks_id_fk" FOREIGN KEY ("notebook_id") REFERENCES "public"."notebooks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "studio_items_notebook_id_idx" ON "studio_items" USING btree ("notebook_id");