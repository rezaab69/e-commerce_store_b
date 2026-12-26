-- P6-WP5: what visitors chose about being measured (SFR-011), and the product feeds of a store (MKT-002).
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE "tenant"."consent_records" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"consent_id" uuid NOT NULL,
	"analytics" boolean NOT NULL,
	"marketing" boolean NOT NULL,
	"region" text NOT NULL,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "consent_records_store_id_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "consent_records_region_check" CHECK (region in ('opt_in', 'opt_out'))
);
--> statement-breakpoint
ALTER TABLE "tenant"."consent_records" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tenant"."consent_records" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "tenant"."product_feeds" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"is_enabled" boolean NOT NULL,
	"file_key" text,
	"generated_at" timestamp with time zone,
	"items_count" integer DEFAULT 0 NOT NULL,
	"skipped_count" integer DEFAULT 0 NOT NULL,
	"failed_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "product_feeds_store_id_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "product_feeds_store_id_channel_key" UNIQUE("store_id","channel"),
	CONSTRAINT "product_feeds_channel_check" CHECK (channel in ('google', 'meta')),
	CONSTRAINT "product_feeds_counts_check" CHECK (items_count >= 0 and skipped_count >= 0)
);
--> statement-breakpoint
ALTER TABLE "tenant"."product_feeds" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tenant"."product_feeds" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE INDEX "consent_records_store_id_created_at_idx" ON "tenant"."consent_records" USING btree ("store_id","created_at");
--> statement-breakpoint
CREATE POLICY "store_isolation" ON "tenant"."consent_records" AS PERMISSIVE FOR ALL TO public USING (store_id = (select tenant.current_store_id())) WITH CHECK (store_id = (select tenant.current_store_id()));
--> statement-breakpoint
CREATE POLICY "store_isolation" ON "tenant"."product_feeds" AS PERMISSIVE FOR ALL TO public USING (store_id = (select tenant.current_store_id())) WITH CHECK (store_id = (select tenant.current_store_id()));
