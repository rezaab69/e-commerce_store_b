-- Security hardening and trust & safety (P7-WP8): a store's own address of emails (NTF-003), reports of
-- abuse from everybody and from the platform's own signals, and consent that a complaint withdraws.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE "tenant"."sender_domains" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"address" text NOT NULL,
	"domain" text NOT NULL,
	"selector" text NOT NULL,
	"public_key" text NOT NULL,
	"private_key_encrypted" "bytea" NOT NULL,
	"private_key_id" text NOT NULL,
	"status" text NOT NULL,
	"problem" text,
	"has_dmarc" boolean,
	"failing_since" timestamp with time zone,
	"verified_at" timestamp with time zone,
	"requested_at" timestamp with time zone NOT NULL,
	"last_checked_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "sender_domains_store_id_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "sender_domains_store_id_key" UNIQUE("store_id"),
	CONSTRAINT "sender_domains_status_check" CHECK (status in ('pending', 'verified', 'failed')),
	CONSTRAINT "sender_domains_problem_check" CHECK (problem in ('missing', 'mismatch', 'dns_unavailable')),
	CONSTRAINT "sender_domains_verified_check" CHECK (status <> 'verified' or verified_at is not null)
);
--> statement-breakpoint
ALTER TABLE "tenant"."sender_domains" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant"."sender_domains" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant"."customers" DROP CONSTRAINT "customers_consent_source_check";--> statement-breakpoint
ALTER TABLE "platform"."abuse_reports" ADD COLUMN "source" text DEFAULT 'staff' NOT NULL;--> statement-breakpoint
ALTER TABLE "platform"."abuse_reports" ADD COLUMN "signal_key" text;--> statement-breakpoint
ALTER TABLE "platform"."abuse_reports" ADD CONSTRAINT "abuse_reports_signal_key_key" UNIQUE("signal_key");--> statement-breakpoint
ALTER TABLE "tenant"."customers" ADD CONSTRAINT "customers_consent_source_check" CHECK (marketing_consent_source in ('checkout', 'account', 'newsletter', 'admin', 'import', 'email_link', 'complaint')) NOT VALID;--> statement-breakpoint
ALTER TABLE "tenant"."customers" VALIDATE CONSTRAINT "customers_consent_source_check";--> statement-breakpoint
ALTER TABLE "platform"."abuse_reports" ADD CONSTRAINT "abuse_reports_source_check" CHECK (source in ('staff', 'public', 'signal') and (source = 'signal') = (signal_key is not null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "platform"."abuse_reports" VALIDATE CONSTRAINT "abuse_reports_source_check";--> statement-breakpoint
CREATE POLICY "store_isolation" ON "tenant"."sender_domains" AS PERMISSIVE FOR ALL TO public USING (store_id = (select tenant.current_store_id())) WITH CHECK (store_id = (select tenant.current_store_id()));
