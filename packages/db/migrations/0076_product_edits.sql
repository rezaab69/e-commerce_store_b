-- The same change to many products, and saved views of the admin's lists (P8-WP7; CAT-006). Written by
-- drizzle-kit; the lock timeout, the forced row-level security and NOT VALID were added by hand.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "tenant"."saved_views" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"list" text NOT NULL,
	"name" text NOT NULL,
	"query" jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "saved_views_store_id_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "saved_views_list_check" CHECK (list in ('products', 'orders', 'customers'))
);
--> statement-breakpoint
ALTER TABLE "tenant"."saved_views" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant"."saved_views" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant"."bulk_jobs" DROP CONSTRAINT "bulk_jobs_kind_check";--> statement-breakpoint
ALTER TABLE "tenant"."bulk_jobs" ADD COLUMN "position" text;--> statement-breakpoint
CREATE UNIQUE INDEX "saved_views_store_id_list_name_key" ON "tenant"."saved_views" USING btree ("store_id","list",lower("name"));--> statement-breakpoint
ALTER TABLE "tenant"."bulk_jobs" ADD CONSTRAINT "bulk_jobs_kind_check" CHECK (kind in ('product_import', 'product_export', 'inventory_import', 'inventory_export', 'customer_import', 'customer_export', 'order_export', 'audit_export', 'store_export', 'product_edit')) NOT VALID;--> statement-breakpoint
ALTER TABLE "tenant"."bulk_jobs" VALIDATE CONSTRAINT "bulk_jobs_kind_check";--> statement-breakpoint
CREATE POLICY "store_isolation" ON "tenant"."saved_views" AS PERMISSIVE FOR ALL TO public USING (store_id = (select tenant.current_store_id())) WITH CHECK (store_id = (select tenant.current_store_id()));
