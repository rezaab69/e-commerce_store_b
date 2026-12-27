-- The platform console (P7-WP4; PLT-001 to PLT-007): sessions of platform staff apart from those of
-- merchants, visits to a store's admin, abuse reports, and the platform's figures by day.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE "platform"."abuse_reports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid,
	"category" text NOT NULL,
	"url" text NOT NULL,
	"details" text NOT NULL,
	"reporter_email" text,
	"filed_by" uuid,
	"status" text NOT NULL,
	"assigned_to" uuid,
	"outcome" text,
	"resolution" text,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "abuse_reports_category_check" CHECK (category in ('fraud', 'counterfeit', 'intellectual_property', 'prohibited_goods', 'illegal_content', 'phishing', 'spam', 'other')),
	CONSTRAINT "abuse_reports_status_check" CHECK (status in ('open', 'reviewing', 'resolved')),
	CONSTRAINT "abuse_reports_outcome_check" CHECK (outcome in ('dismissed', 'warned', 'suspended', 'closed')),
	CONSTRAINT "abuse_reports_resolved_check" CHECK ((status = 'resolved') = (outcome is not null and resolution is not null and resolved_at is not null))
);
--> statement-breakpoint
CREATE TABLE "platform"."impersonations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"staff_user_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"elevated" boolean NOT NULL,
	"code_hash" text NOT NULL,
	"code_expires_at" timestamp with time zone NOT NULL,
	"code_used_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "impersonations_code_hash_key" UNIQUE("code_hash"),
	CONSTRAINT "impersonations_reason_check" CHECK (length(reason) between 1 and 500),
	CONSTRAINT "impersonations_expires_at_check" CHECK (expires_at <= created_at + interval '60 minutes')
);
--> statement-breakpoint
CREATE TABLE "platform"."daily_metrics" (
	"day" date NOT NULL,
	"metric" text NOT NULL,
	"currency_code" text NOT NULL,
	"value" bigint NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "daily_metrics_pkey" PRIMARY KEY("day","metric","currency_code"),
	CONSTRAINT "daily_metrics_currency_code_check" CHECK (currency_code ~ '^([A-Z]{3})?$')
);
--> statement-breakpoint
CREATE TABLE "platform"."staff_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"ip" "inet",
	"user_agent" text,
	"created_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"pending_until" timestamp with time zone,
	"ended_at" timestamp with time zone,
	CONSTRAINT "staff_sessions_token_hash_key" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "platform"."sessions" ADD COLUMN "impersonation_id" uuid;--> statement-breakpoint
ALTER TABLE "platform"."abuse_reports" ADD CONSTRAINT "abuse_reports_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "platform"."stores"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."abuse_reports" ADD CONSTRAINT "abuse_reports_filed_by_users_id_fk" FOREIGN KEY ("filed_by") REFERENCES "platform"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."abuse_reports" ADD CONSTRAINT "abuse_reports_assigned_to_users_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "platform"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."impersonations" ADD CONSTRAINT "impersonations_staff_user_id_users_id_fk" FOREIGN KEY ("staff_user_id") REFERENCES "platform"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."impersonations" ADD CONSTRAINT "impersonations_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "platform"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."staff_sessions" ADD CONSTRAINT "staff_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "platform"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "abuse_reports_status_created_at_idx" ON "platform"."abuse_reports" USING btree ("status","created_at","id");--> statement-breakpoint
CREATE INDEX "abuse_reports_store_id_idx" ON "platform"."abuse_reports" USING btree ("store_id");--> statement-breakpoint
CREATE INDEX "impersonations_store_id_idx" ON "platform"."impersonations" USING btree ("store_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "impersonations_staff_user_id_idx" ON "platform"."impersonations" USING btree ("staff_user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "staff_sessions_user_id_idx" ON "platform"."staff_sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "staff_sessions_expires_at_idx" ON "platform"."staff_sessions" USING btree ("expires_at");--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "platform"."staff_sessions" TO sb_runtime;--> statement-breakpoint
-- Who visited which store and why is a record: it is added to and ended, and never deleted.
GRANT SELECT, INSERT ON "platform"."impersonations" TO sb_runtime;--> statement-breakpoint
GRANT UPDATE ("code_used_at", "ended_at") ON "platform"."impersonations" TO sb_runtime;--> statement-breakpoint
GRANT SELECT, INSERT ON "platform"."abuse_reports" TO sb_runtime;--> statement-breakpoint
GRANT UPDATE ("status", "assigned_to", "outcome", "resolution", "resolved_at", "updated_at") ON "platform"."abuse_reports" TO sb_runtime;--> statement-breakpoint
-- The worker's system role writes the figures; the API only reads them.
GRANT SELECT ON "platform"."daily_metrics" TO sb_runtime;--> statement-breakpoint
-- The theme catalog (PLT-006): staff retire and withdraw; what a version contains never changes.
GRANT UPDATE ("status", "updated_at") ON "platform"."themes" TO sb_runtime;--> statement-breakpoint
GRANT UPDATE ("status") ON "platform"."theme_versions" TO sb_runtime;
