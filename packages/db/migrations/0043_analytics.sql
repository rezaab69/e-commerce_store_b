-- P6-WP4: what visitors did, by month, and what each day adds up to (ANL-001, ANL-003); where an order's
-- shopper came from (MKT-001). The events are append-only for the runtime role.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE "tenant"."analytics_events" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"type" text NOT NULL,
	"session_id" uuid NOT NULL,
	"visitor_id" text,
	"path" text NOT NULL,
	"source" text NOT NULL,
	"medium" text,
	"campaign" text,
	"utm" jsonb,
	"product_id" uuid,
	"cart_id" uuid,
	"order_id" uuid,
	"device" text,
	CONSTRAINT "analytics_events_pkey" PRIMARY KEY("store_id","id","occurred_at"),
	CONSTRAINT "analytics_events_type_check" CHECK (type in ('page_view', 'product_view', 'add_to_cart', 'checkout_started', 'purchase')),
	CONSTRAINT "analytics_events_device_check" CHECK (device in ('desktop', 'mobile', 'tablet'))
) PARTITION BY RANGE ("occurred_at");
--> statement-breakpoint
ALTER TABLE "tenant"."analytics_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tenant"."analytics_events" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "tenant"."daily_metrics" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"date" date NOT NULL,
	"metric" text NOT NULL,
	"dimension" text NOT NULL,
	"value" bigint NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "daily_metrics_store_id_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "daily_metrics_store_id_metric_date_dimension_key" UNIQUE("store_id","metric","date","dimension"),
	CONSTRAINT "daily_metrics_metric_check" CHECK (metric in ('visitors', 'sessions', 'page_views', 'product_sessions', 'cart_sessions', 'checkout_sessions', 'purchase_sessions', 'source_sessions')),
	CONSTRAINT "daily_metrics_value_check" CHECK (value >= 0)
);
--> statement-breakpoint
ALTER TABLE "tenant"."daily_metrics" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tenant"."daily_metrics" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tenant"."orders" ADD COLUMN "attribution" jsonb;
--> statement-breakpoint
CREATE INDEX "analytics_events_store_id_occurred_at_idx" ON "tenant"."analytics_events" USING btree ("store_id","occurred_at");
--> statement-breakpoint
CREATE POLICY "store_isolation" ON "tenant"."analytics_events" AS PERMISSIVE FOR ALL TO public USING (store_id = (select tenant.current_store_id())) WITH CHECK (store_id = (select tenant.current_store_id()));
--> statement-breakpoint
CREATE POLICY "store_isolation" ON "tenant"."daily_metrics" AS PERMISSIVE FOR ALL TO public USING (store_id = (select tenant.current_store_id())) WITH CHECK (store_id = (select tenant.current_store_id()));
--> statement-breakpoint
-- This month and the next eleven; the worker's daily maintenance job keeps a year ahead.
SELECT platform.create_monthly_partitions('tenant.analytics_events', (now() AT TIME ZONE 'UTC')::date, 12);
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON "tenant"."analytics_events" FROM sb_runtime;
