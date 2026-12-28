-- Webhooks of a store and their deliveries (P8-WP2; API-005). Written by drizzle-kit; the lock timeout
-- and the forced row-level security were added by hand.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "tenant"."webhook_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"webhook_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"topic" text NOT NULL,
	"payload" text NOT NULL,
	"status" text NOT NULL,
	"attempts" integer NOT NULL,
	"response_status" integer,
	"failure" text,
	"duration_ms" integer,
	"replay_of" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"last_attempt_at" timestamp with time zone,
	"next_attempt_at" timestamp with time zone,
	CONSTRAINT "webhook_deliveries_store_id_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "webhook_deliveries_status_check" CHECK (status in ('queued', 'delivered', 'failed', 'cancelled')),
	CONSTRAINT "webhook_deliveries_next_attempt_check" CHECK ((status = 'queued') = (next_attempt_at is not null))
);
--> statement-breakpoint
ALTER TABLE "tenant"."webhook_deliveries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant"."webhook_deliveries" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "tenant"."webhooks" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"name" text NOT NULL,
	"url" text NOT NULL,
	"topics" text[] NOT NULL,
	"secret_encrypted" "bytea" NOT NULL,
	"secret_key_id" text NOT NULL,
	"previous_secret_encrypted" "bytea",
	"previous_secret_key_id" text,
	"previous_secret_expires_at" timestamp with time zone,
	"enabled" boolean NOT NULL,
	"disabled_reason" text,
	"failing_since" timestamp with time zone,
	"last_delivered_at" timestamp with time zone,
	"sending_until" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "webhooks_store_id_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "webhooks_topics_check" CHECK (cardinality(topics) > 0),
	CONSTRAINT "webhooks_disabled_check" CHECK (enabled = (disabled_reason is null) and (disabled_reason is null or disabled_reason in ('switched_off', 'failing'))),
	CONSTRAINT "webhooks_previous_check" CHECK ((previous_secret_encrypted is null) = (previous_secret_key_id is null) and (previous_secret_encrypted is null) = (previous_secret_expires_at is null))
);
--> statement-breakpoint
ALTER TABLE "tenant"."webhooks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant"."webhooks" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant"."webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_webhook_fk" FOREIGN KEY ("store_id","webhook_id") REFERENCES "tenant"."webhooks"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "webhook_deliveries_store_id_webhook_id_created_at_id_idx" ON "tenant"."webhook_deliveries" USING btree ("store_id","webhook_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "webhook_deliveries_store_id_next_attempt_at_idx" ON "tenant"."webhook_deliveries" USING btree ("store_id","next_attempt_at") WHERE status = 'queued';--> statement-breakpoint
CREATE POLICY "store_isolation" ON "tenant"."webhook_deliveries" AS PERMISSIVE FOR ALL TO public USING (store_id = (select tenant.current_store_id())) WITH CHECK (store_id = (select tenant.current_store_id()));--> statement-breakpoint
CREATE POLICY "store_isolation" ON "tenant"."webhooks" AS PERMISSIVE FOR ALL TO public USING (store_id = (select tenant.current_store_id())) WITH CHECK (store_id = (select tenant.current_store_id()));
