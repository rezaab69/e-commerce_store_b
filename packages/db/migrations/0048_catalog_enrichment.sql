-- Catalog enrichment (P6-WP8): custom data, reviews, low-stock notices and scheduled publishing
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE "tenant"."low_stock_notices" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"digest_id" uuid NOT NULL,
	"noticed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "low_stock_notices_store_id_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "low_stock_notices_store_id_variant_id_key" UNIQUE("store_id","variant_id")
);
--> statement-breakpoint
ALTER TABLE "tenant"."low_stock_notices" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tenant"."low_stock_notices" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "tenant"."metafield_definitions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"owner_type" text NOT NULL,
	"key" text NOT NULL,
	"type" text NOT NULL,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"rules" jsonb NOT NULL,
	"is_visible" boolean NOT NULL,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "metafield_definitions_store_id_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "metafield_definitions_store_id_owner_type_key_key" UNIQUE("store_id","owner_type","key"),
	CONSTRAINT "metafield_definitions_owner_type_check" CHECK (owner_type in ('product', 'variant', 'collection', 'customer', 'order')),
	CONSTRAINT "metafield_definitions_type_check" CHECK (type in ('text', 'multiline_text', 'rich_text', 'number', 'boolean', 'date', 'color', 'url', 'image')),
	CONSTRAINT "metafield_definitions_is_visible_check" CHECK (not is_visible or owner_type in ('product', 'variant', 'collection'))
);
--> statement-breakpoint
ALTER TABLE "tenant"."metafield_definitions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tenant"."metafield_definitions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "tenant"."metafield_values" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"definition_id" uuid NOT NULL,
	"owner_type" text NOT NULL,
	"owner_id" uuid NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "metafield_values_store_id_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "metafield_values_store_id_definition_id_owner_id_key" UNIQUE("store_id","definition_id","owner_id"),
	CONSTRAINT "metafield_values_value_check" CHECK (jsonb_typeof(value) in ('string', 'number', 'boolean'))
);
--> statement-breakpoint
ALTER TABLE "tenant"."metafield_values" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tenant"."metafield_values" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "tenant"."product_ratings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"reviews_count" integer NOT NULL,
	"rating_sum" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "product_ratings_store_id_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "product_ratings_store_id_product_id_key" UNIQUE("store_id","product_id"),
	CONSTRAINT "product_ratings_check" CHECK (reviews_count >= 0 and rating_sum >= reviews_count)
);
--> statement-breakpoint
ALTER TABLE "tenant"."product_ratings" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tenant"."product_ratings" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "tenant"."review_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	CONSTRAINT "review_requests_store_id_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "review_requests_store_id_order_id_key" UNIQUE("store_id","order_id")
);
--> statement-breakpoint
ALTER TABLE "tenant"."review_requests" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tenant"."review_requests" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "tenant"."reviews" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"status" text NOT NULL,
	"rating" smallint NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"author_name" text NOT NULL,
	"suspicions" text[] NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "reviews_store_id_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "reviews_store_id_order_id_product_id_key" UNIQUE("store_id","order_id","product_id"),
	CONSTRAINT "reviews_status_check" CHECK (status in ('pending', 'published', 'rejected')),
	CONSTRAINT "reviews_rating_check" CHECK (rating between 1 and 5)
);
--> statement-breakpoint
ALTER TABLE "tenant"."reviews" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tenant"."reviews" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tenant"."products" ADD COLUMN "publish_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "tenant"."store_settings" ADD COLUMN "reviews" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "tenant"."low_stock_notices" ADD CONSTRAINT "low_stock_notices_variant_fk" FOREIGN KEY ("store_id","variant_id") REFERENCES "tenant"."product_variants"("store_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "tenant"."metafield_values" ADD CONSTRAINT "metafield_values_definition_fk" FOREIGN KEY ("store_id","definition_id") REFERENCES "tenant"."metafield_definitions"("store_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "tenant"."product_ratings" ADD CONSTRAINT "product_ratings_product_fk" FOREIGN KEY ("store_id","product_id") REFERENCES "tenant"."products"("store_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "tenant"."review_requests" ADD CONSTRAINT "review_requests_order_fk" FOREIGN KEY ("store_id","order_id") REFERENCES "tenant"."orders"("store_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "tenant"."reviews" ADD CONSTRAINT "reviews_product_fk" FOREIGN KEY ("store_id","product_id") REFERENCES "tenant"."products"("store_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "tenant"."reviews" ADD CONSTRAINT "reviews_order_fk" FOREIGN KEY ("store_id","order_id") REFERENCES "tenant"."orders"("store_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "metafield_values_store_id_owner_id_idx" ON "tenant"."metafield_values" USING btree ("store_id","owner_id");
--> statement-breakpoint
CREATE INDEX "reviews_store_id_created_at_idx" ON "tenant"."reviews" USING btree ("store_id","created_at","id");
--> statement-breakpoint
CREATE INDEX "reviews_store_id_product_id_status_created_at_idx" ON "tenant"."reviews" USING btree ("store_id","product_id","status","created_at","id");
--> statement-breakpoint
ALTER TABLE "tenant"."products" ADD CONSTRAINT "products_publish_at_check" CHECK (publish_at is null or status = 'draft') NOT VALID;
--> statement-breakpoint
ALTER TABLE "tenant"."products" VALIDATE CONSTRAINT "products_publish_at_check";
--> statement-breakpoint
CREATE POLICY "store_isolation" ON "tenant"."low_stock_notices" AS PERMISSIVE FOR ALL TO public USING (store_id = (select tenant.current_store_id())) WITH CHECK (store_id = (select tenant.current_store_id()));
--> statement-breakpoint
CREATE POLICY "store_isolation" ON "tenant"."metafield_definitions" AS PERMISSIVE FOR ALL TO public USING (store_id = (select tenant.current_store_id())) WITH CHECK (store_id = (select tenant.current_store_id()));
--> statement-breakpoint
CREATE POLICY "store_isolation" ON "tenant"."metafield_values" AS PERMISSIVE FOR ALL TO public USING (store_id = (select tenant.current_store_id())) WITH CHECK (store_id = (select tenant.current_store_id()));
--> statement-breakpoint
CREATE POLICY "store_isolation" ON "tenant"."product_ratings" AS PERMISSIVE FOR ALL TO public USING (store_id = (select tenant.current_store_id())) WITH CHECK (store_id = (select tenant.current_store_id()));
--> statement-breakpoint
CREATE POLICY "store_isolation" ON "tenant"."review_requests" AS PERMISSIVE FOR ALL TO public USING (store_id = (select tenant.current_store_id())) WITH CHECK (store_id = (select tenant.current_store_id()));
--> statement-breakpoint
CREATE POLICY "store_isolation" ON "tenant"."reviews" AS PERMISSIVE FOR ALL TO public USING (store_id = (select tenant.current_store_id())) WITH CHECK (store_id = (select tenant.current_store_id()));
