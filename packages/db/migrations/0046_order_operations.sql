-- Order operations (P6-WP7): draft orders, invoices, pickup and local delivery, held payments, order
-- exports, and the emails of P6-WP7 and P6-WP8
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE "tenant"."draft_orders" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"number" bigint NOT NULL,
	"cart_id" uuid NOT NULL,
	"total_amount" bigint NOT NULL,
	"item_count" integer NOT NULL,
	"email" text NOT NULL,
	"customer_name" text NOT NULL,
	"message" text NOT NULL,
	"sent_at" timestamp with time zone,
	"order_id" uuid,
	"created_by" uuid,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "draft_orders_store_id_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "draft_orders_store_id_number_key" UNIQUE("store_id","number"),
	CONSTRAINT "draft_orders_store_id_cart_id_key" UNIQUE("store_id","cart_id"),
	CONSTRAINT "draft_orders_amounts_check" CHECK (total_amount >= 0 and item_count >= 0),
	CONSTRAINT "draft_orders_version_check" CHECK (version >= 1)
);
--> statement-breakpoint
ALTER TABLE "tenant"."draft_orders" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tenant"."draft_orders" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "tenant"."invoices" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"number" bigint,
	"name" text NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	CONSTRAINT "invoices_store_id_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "invoices_store_id_order_id_key" UNIQUE("store_id","order_id"),
	CONSTRAINT "invoices_store_id_number_key" UNIQUE("store_id","number")
);
--> statement-breakpoint
ALTER TABLE "tenant"."invoices" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tenant"."invoices" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "tenant"."delivery_options" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"amount" bigint NOT NULL,
	"instructions" text NOT NULL,
	"country_code" text NOT NULL,
	"region_code" text NOT NULL,
	"cities" text[] NOT NULL,
	"postal_prefixes" text[] NOT NULL,
	"min_order_amount" bigint NOT NULL,
	"is_active" boolean NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "delivery_options_store_id_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "delivery_options_kind_check" CHECK (kind in ('pickup', 'local_delivery')),
	CONSTRAINT "delivery_options_amounts_check" CHECK (amount >= 0 and min_order_amount >= 0),
	CONSTRAINT "delivery_options_area_check" CHECK ((kind = 'pickup') = (country_code = ''))
);
--> statement-breakpoint
ALTER TABLE "tenant"."delivery_options" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tenant"."delivery_options" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tenant"."bulk_jobs" DROP CONSTRAINT "bulk_jobs_kind_check";
--> statement-breakpoint
ALTER TABLE "tenant"."email_messages" DROP CONSTRAINT "email_messages_type_check";
--> statement-breakpoint
ALTER TABLE "tenant"."store_counters" DROP CONSTRAINT "store_counters_key_check";
--> statement-breakpoint
ALTER TABLE "tenant"."cart_lines" ADD COLUMN "fixed_price_amount" bigint;
--> statement-breakpoint
ALTER TABLE "tenant"."cart_lines" ADD COLUMN "custom" jsonb;
--> statement-breakpoint
ALTER TABLE "tenant"."carts" ADD COLUMN "is_prepared" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "tenant"."carts" ADD COLUMN "fixed_shipping" jsonb;
--> statement-breakpoint
ALTER TABLE "tenant"."order_lines" ADD COLUMN "is_custom" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "tenant"."order_shipping_lines" ADD COLUMN "method" text DEFAULT 'shipping' NOT NULL;
--> statement-breakpoint
ALTER TABLE "tenant"."order_shipping_lines" ADD COLUMN "instructions" text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "tenant"."orders" ADD COLUMN "payment_action" text;
--> statement-breakpoint
ALTER TABLE "tenant"."store_settings" ADD COLUMN "invoices" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "tenant"."draft_orders" ADD CONSTRAINT "draft_orders_cart_fk" FOREIGN KEY ("store_id","cart_id") REFERENCES "tenant"."carts"("store_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "tenant"."invoices" ADD CONSTRAINT "invoices_order_fk" FOREIGN KEY ("store_id","order_id") REFERENCES "tenant"."orders"("store_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "draft_orders_store_id_created_at_idx" ON "tenant"."draft_orders" USING btree ("store_id","created_at","id");
--> statement-breakpoint
CREATE INDEX "delivery_options_store_id_position_idx" ON "tenant"."delivery_options" USING btree ("store_id","position");
--> statement-breakpoint
ALTER TABLE "tenant"."bulk_jobs" ADD CONSTRAINT "bulk_jobs_kind_check" CHECK (kind in ('product_import', 'product_export', 'inventory_import', 'inventory_export', 'customer_import', 'customer_export', 'order_export')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "tenant"."bulk_jobs" VALIDATE CONSTRAINT "bulk_jobs_kind_check";
--> statement-breakpoint
ALTER TABLE "tenant"."cart_lines" ADD CONSTRAINT "cart_lines_custom_check" CHECK (fixed_price_amount >= 0 and (custom is null or fixed_price_amount is not null)) NOT VALID;
--> statement-breakpoint
ALTER TABLE "tenant"."cart_lines" VALIDATE CONSTRAINT "cart_lines_custom_check";
--> statement-breakpoint
ALTER TABLE "tenant"."email_messages" ADD CONSTRAINT "email_messages_type_check" CHECK (type in ('order_confirmation', 'shipping_confirmation', 'shipping_update', 'order_cancelled', 'order_refunded', 'sign_in_code', 'staff_new_order', 'staff_contact_message', 'abandoned_checkout', 'order_invoice', 'ready_for_pickup', 'staff_capture_reminder', 'staff_low_stock', 'review_request')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "tenant"."email_messages" VALIDATE CONSTRAINT "email_messages_type_check";
--> statement-breakpoint
ALTER TABLE "tenant"."order_shipping_lines" ADD CONSTRAINT "order_shipping_lines_method_check" CHECK (method in ('shipping', 'pickup', 'local_delivery')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "tenant"."order_shipping_lines" VALIDATE CONSTRAINT "order_shipping_lines_method_check";
--> statement-breakpoint
ALTER TABLE "tenant"."orders" ADD CONSTRAINT "orders_payment_action_check" CHECK (payment_action is null or (payment_action in ('capture', 'void') and financial_status = 'authorized')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "tenant"."orders" VALIDATE CONSTRAINT "orders_payment_action_check";
--> statement-breakpoint
ALTER TABLE "tenant"."store_counters" ADD CONSTRAINT "store_counters_key_check" CHECK (key in ('order_number', 'invoice_number', 'draft_number')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "tenant"."store_counters" VALIDATE CONSTRAINT "store_counters_key_check";
--> statement-breakpoint
CREATE POLICY "store_isolation" ON "tenant"."draft_orders" AS PERMISSIVE FOR ALL TO public USING (store_id = (select tenant.current_store_id())) WITH CHECK (store_id = (select tenant.current_store_id()));
--> statement-breakpoint
CREATE POLICY "store_isolation" ON "tenant"."invoices" AS PERMISSIVE FOR ALL TO public USING (store_id = (select tenant.current_store_id())) WITH CHECK (store_id = (select tenant.current_store_id()));
--> statement-breakpoint
CREATE POLICY "store_isolation" ON "tenant"."delivery_options" AS PERMISSIVE FOR ALL TO public USING (store_id = (select tenant.current_store_id())) WITH CHECK (store_id = (select tenant.current_store_id()));
