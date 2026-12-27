-- Who accepted which version of a legal document (P7-WP6, P7.6.4), and exports of a whole store as
-- bulk jobs (P7.6.2).
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE "platform"."legal_acceptances" (
	"id" uuid PRIMARY KEY NOT NULL,
	"document" text NOT NULL,
	"version" text NOT NULL,
	"user_id" uuid NOT NULL,
	"organization_id" uuid,
	"accepted_at" timestamp with time zone NOT NULL,
	"ip" "inet",
	"user_agent" text,
	CONSTRAINT "legal_acceptances_user_id_document_version_organization_id_key" UNIQUE NULLS NOT DISTINCT("user_id","document","version","organization_id"),
	CONSTRAINT "legal_acceptances_document_check" CHECK (document in ('terms', 'privacy', 'dpa')),
	CONSTRAINT "legal_acceptances_organization_check" CHECK ((document = 'dpa') = (organization_id is not null))
);
--> statement-breakpoint
ALTER TABLE "tenant"."bulk_jobs" DROP CONSTRAINT "bulk_jobs_kind_check";--> statement-breakpoint
ALTER TABLE "platform"."legal_acceptances" ADD CONSTRAINT "legal_acceptances_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "platform"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."legal_acceptances" ADD CONSTRAINT "legal_acceptances_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "platform"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "legal_acceptances_organization_id_idx" ON "platform"."legal_acceptances" USING btree ("organization_id");--> statement-breakpoint
ALTER TABLE "tenant"."bulk_jobs" ADD CONSTRAINT "bulk_jobs_kind_check" CHECK (kind in ('product_import', 'product_export', 'inventory_import', 'inventory_export', 'customer_import', 'customer_export', 'order_export', 'audit_export', 'store_export')) NOT VALID;--> statement-breakpoint
ALTER TABLE "tenant"."bulk_jobs" VALIDATE CONSTRAINT "bulk_jobs_kind_check";
--> statement-breakpoint
-- A record can be added, and then neither changed nor removed.
GRANT SELECT, INSERT ON "platform"."legal_acceptances" TO sb_runtime;
--> statement-breakpoint
COMMENT ON COLUMN "platform"."legal_acceptances"."ip" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "platform"."legal_acceptances"."user_agent" IS 'pii';
