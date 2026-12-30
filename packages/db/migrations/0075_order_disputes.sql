-- Risk and disputes of payments (P8-WP7; PAY-010). Written by drizzle-kit; the lock timeout, the
-- forced row-level security and NOT VALID were added by hand.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "tenant"."payment_disputes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"order_id" uuid,
	"payment_session_id" uuid,
	"provider" text NOT NULL,
	"provider_ref" text,
	"status" text NOT NULL,
	"reason" text NOT NULL,
	"amount" bigint NOT NULL,
	"currency_code" text NOT NULL,
	"respond_by" timestamp with time zone,
	"opened_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "payment_disputes_store_id_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "payment_disputes_store_id_provider_provider_ref_key" UNIQUE("store_id","provider","provider_ref"),
	CONSTRAINT "payment_disputes_amount_check" CHECK (amount > 0),
	CONSTRAINT "payment_disputes_status_check" CHECK (status IN ('needs_response', 'under_review', 'won', 'lost')),
	CONSTRAINT "payment_disputes_reason_check" CHECK (reason IN ('fraudulent', 'not_received', 'not_as_described', 'duplicate', 'other')),
	CONSTRAINT "payment_disputes_closed_check" CHECK ((closed_at IS NOT NULL) = (status IN ('won', 'lost'))),
	CONSTRAINT "payment_disputes_source_check" CHECK ((order_id IS NULL) <> (payment_session_id IS NULL) AND (payment_session_id IS NULL) = (provider_ref IS NULL))
);
--> statement-breakpoint
ALTER TABLE "tenant"."payment_disputes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant"."payment_disputes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant"."payment_sessions" ADD COLUMN "risk_level" text;--> statement-breakpoint
ALTER TABLE "tenant"."payment_sessions" ADD COLUMN "risk_reasons" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant"."payment_disputes" ADD CONSTRAINT "payment_disputes_order_fk" FOREIGN KEY ("store_id","order_id") REFERENCES "tenant"."orders"("store_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant"."payment_disputes" ADD CONSTRAINT "payment_disputes_payment_session_fk" FOREIGN KEY ("store_id","payment_session_id") REFERENCES "tenant"."payment_sessions"("store_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_disputes_store_id_order_id_idx" ON "tenant"."payment_disputes" USING btree ("store_id","order_id");--> statement-breakpoint
CREATE INDEX "payment_disputes_store_id_payment_session_id_idx" ON "tenant"."payment_disputes" USING btree ("store_id","payment_session_id");--> statement-breakpoint
ALTER TABLE "tenant"."payment_sessions" ADD CONSTRAINT "payment_sessions_risk_level_check" CHECK (risk_level IN ('normal', 'elevated', 'high')) NOT VALID;--> statement-breakpoint
ALTER TABLE "tenant"."payment_sessions" VALIDATE CONSTRAINT "payment_sessions_risk_level_check";--> statement-breakpoint
CREATE POLICY "store_isolation" ON "tenant"."payment_disputes" AS PERMISSIVE FOR ALL TO public USING (store_id = (select tenant.current_store_id())) WITH CHECK (store_id = (select tenant.current_store_id()));
