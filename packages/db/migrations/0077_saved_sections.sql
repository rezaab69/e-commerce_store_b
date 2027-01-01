-- Sections kept under a name to be used again (P5-WP11; THM-018). Written by drizzle-kit; the lock
-- timeout and the forced row-level security were added by hand.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "tenant"."saved_sections" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"name" text NOT NULL,
	"theme_slug" text NOT NULL,
	"sections" jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "saved_sections_store_id_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "saved_sections_sections_check" CHECK (jsonb_typeof(sections) = 'array')
);
--> statement-breakpoint
ALTER TABLE "tenant"."saved_sections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant"."saved_sections" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX "saved_sections_store_id_name_key" ON "tenant"."saved_sections" USING btree ("store_id",lower("name"));--> statement-breakpoint
CREATE POLICY "store_isolation" ON "tenant"."saved_sections" AS PERMISSIVE FOR ALL TO public USING (store_id = (select tenant.current_store_id())) WITH CHECK (store_id = (select tenant.current_store_id()));