-- Subscriptions that are paid for (P7-WP2; BIL-002 to BIL-005; ADR-025): the platform keeps the
-- periods, the invoices and the payments itself, and an organization's credit with it. Invoices are
-- a record of business: the runtime role cannot delete one, nor change what it says.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE "platform"."billing_counters" (
	"key" text PRIMARY KEY NOT NULL,
	"value" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "platform"."billing_credits" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"currency_code" text NOT NULL,
	"reason" text NOT NULL,
	"invoice_id" uuid,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "billing_credits_amount_check" CHECK (amount <> 0)
);
--> statement-breakpoint
CREATE TABLE "platform"."billing_details" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"legal_name" text NOT NULL,
	"email" text NOT NULL,
	"tax_id" text NOT NULL,
	"address" text NOT NULL,
	"country_code" text NOT NULL,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "billing_details_country_code_check" CHECK (country_code ~ '^[A-Z]{2}$')
);
--> statement-breakpoint
CREATE TABLE "platform"."billing_invoices" (
	"id" uuid PRIMARY KEY NOT NULL,
	"number" bigint NOT NULL,
	"organization_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"plan_id" uuid NOT NULL,
	"plan_name" text NOT NULL,
	"interval" text NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"currency_code" text NOT NULL,
	"subtotal_amount" bigint NOT NULL,
	"tax_percent" text,
	"tax_amount" bigint NOT NULL,
	"total_amount" bigint NOT NULL,
	"credit_amount" bigint NOT NULL,
	"due_amount" bigint NOT NULL,
	"buyer" jsonb NOT NULL,
	"seller" jsonb NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"paid_at" timestamp with time zone,
	"voided_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "billing_invoices_number_key" UNIQUE("number"),
	CONSTRAINT "billing_invoices_kind_check" CHECK (kind in ('start', 'renewal', 'upgrade', 'interval')),
	CONSTRAINT "billing_invoices_status_check" CHECK (status in ('open', 'paid', 'void')),
	CONSTRAINT "billing_invoices_interval_check" CHECK ("interval" in ('month', 'year')),
	CONSTRAINT "billing_invoices_paid_check" CHECK ((status = 'paid') = (paid_at is not null)),
	CONSTRAINT "billing_invoices_amounts_check" CHECK (subtotal_amount >= 0 and tax_amount >= 0 and credit_amount >= 0 and due_amount >= 0 and total_amount = subtotal_amount + tax_amount and total_amount = credit_amount + due_amount)
);
--> statement-breakpoint
CREATE TABLE "platform"."billing_payments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"invoice_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"ref" text NOT NULL,
	"status" text NOT NULL,
	"amount" bigint NOT NULL,
	"currency_code" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "billing_payments_provider_ref_key" UNIQUE("provider","ref"),
	CONSTRAINT "billing_payments_status_check" CHECK (status in ('open', 'taking', 'paid', 'failed')),
	CONSTRAINT "billing_payments_amount_check" CHECK (amount > 0)
);
--> statement-breakpoint
ALTER TABLE "platform"."subscriptions" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
UPDATE "platform"."subscriptions" "s" SET "organization_id" = "store"."organization_id"
FROM "platform"."stores" "store" WHERE "store"."id" = "s"."store_id";
--> statement-breakpoint
ALTER TABLE "platform"."subscriptions" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "platform"."subscriptions" ADD COLUMN "current_period_start" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "platform"."subscriptions" ADD COLUMN "anchor_day" integer;
--> statement-breakpoint
ALTER TABLE "platform"."subscriptions" ADD COLUMN "next_plan_id" uuid;
--> statement-breakpoint
ALTER TABLE "platform"."subscriptions" ADD COLUMN "next_interval" text;
--> statement-breakpoint
ALTER TABLE "platform"."billing_credits" ADD CONSTRAINT "billing_credits_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "platform"."organizations"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "platform"."billing_credits" ADD CONSTRAINT "billing_credits_invoice_id_billing_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "platform"."billing_invoices"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "platform"."billing_details" ADD CONSTRAINT "billing_details_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "platform"."organizations"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "platform"."billing_invoices" ADD CONSTRAINT "billing_invoices_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "platform"."organizations"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "platform"."billing_invoices" ADD CONSTRAINT "billing_invoices_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "platform"."stores"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "platform"."billing_invoices" ADD CONSTRAINT "billing_invoices_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "platform"."plans"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "platform"."billing_payments" ADD CONSTRAINT "billing_payments_invoice_id_billing_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "platform"."billing_invoices"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "platform"."billing_payments" ADD CONSTRAINT "billing_payments_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "platform"."stores"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "billing_credits_organization_id_idx" ON "platform"."billing_credits" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX "billing_credits_invoice_id_idx" ON "platform"."billing_credits" USING btree ("invoice_id");
--> statement-breakpoint
CREATE INDEX "billing_invoices_store_id_issued_at_idx" ON "platform"."billing_invoices" USING btree ("store_id","issued_at","id");
--> statement-breakpoint
CREATE INDEX "billing_invoices_organization_id_idx" ON "platform"."billing_invoices" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX "billing_invoices_plan_id_idx" ON "platform"."billing_invoices" USING btree ("plan_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "billing_invoices_open_key" ON "platform"."billing_invoices" USING btree ("store_id") WHERE status = 'open';
--> statement-breakpoint
CREATE INDEX "billing_invoices_due_at_idx" ON "platform"."billing_invoices" USING btree ("due_at") WHERE status = 'open';
--> statement-breakpoint
CREATE INDEX "billing_payments_invoice_id_idx" ON "platform"."billing_payments" USING btree ("invoice_id");
--> statement-breakpoint
CREATE INDEX "billing_payments_store_id_idx" ON "platform"."billing_payments" USING btree ("store_id");
--> statement-breakpoint
CREATE INDEX "billing_payments_unsettled_idx" ON "platform"."billing_payments" USING btree ("created_at") WHERE status in ('open', 'taking');
--> statement-breakpoint
CREATE UNIQUE INDEX "billing_payments_taking_key" ON "platform"."billing_payments" USING btree ("invoice_id") WHERE status = 'taking';
--> statement-breakpoint
ALTER TABLE "platform"."subscriptions" ADD CONSTRAINT "subscriptions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "platform"."organizations"("id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "platform"."subscriptions" VALIDATE CONSTRAINT "subscriptions_organization_id_organizations_id_fk";
--> statement-breakpoint
ALTER TABLE "platform"."subscriptions" ADD CONSTRAINT "subscriptions_next_plan_id_plans_id_fk" FOREIGN KEY ("next_plan_id") REFERENCES "platform"."plans"("id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "platform"."subscriptions" VALIDATE CONSTRAINT "subscriptions_next_plan_id_plans_id_fk";
--> statement-breakpoint
ALTER TABLE "platform"."subscriptions" DROP COLUMN "provider";
--> statement-breakpoint
ALTER TABLE "platform"."subscriptions" DROP COLUMN "provider_customer_ref";
--> statement-breakpoint
ALTER TABLE "platform"."subscriptions" DROP COLUMN "provider_subscription_ref";
--> statement-breakpoint
ALTER TABLE "platform"."subscriptions" ADD CONSTRAINT "subscriptions_next_check" CHECK ((next_plan_id is null) = (next_interval is null) and (next_interval is null or next_interval in ('month', 'year'))) NOT VALID;
--> statement-breakpoint
ALTER TABLE "platform"."subscriptions" VALIDATE CONSTRAINT "subscriptions_next_check";
--> statement-breakpoint
ALTER TABLE "platform"."subscriptions" ADD CONSTRAINT "subscriptions_anchor_day_check" CHECK (anchor_day between 1 and 31) NOT VALID;
--> statement-breakpoint
ALTER TABLE "platform"."subscriptions" VALIDATE CONSTRAINT "subscriptions_anchor_day_check";
--> statement-breakpoint
ALTER TABLE "platform"."subscriptions" ADD CONSTRAINT "subscriptions_period_check" CHECK (status <> 'active' or (billing_interval is not null and current_period_start is not null and current_period_end > current_period_start and anchor_day is not null)) NOT VALID;
--> statement-breakpoint
ALTER TABLE "platform"."subscriptions" VALIDATE CONSTRAINT "subscriptions_period_check";
--> statement-breakpoint
INSERT INTO "platform"."billing_counters" ("key", "value") VALUES ('invoice_number', 0);
--> statement-breakpoint
-- Every organization with a store has details to start from: its name and its billing address. The
-- country is its own, or that of its first store.
INSERT INTO "platform"."billing_details" ("organization_id", "legal_name", "email", "tax_id", "address", "country_code", "version", "created_at", "updated_at")
SELECT DISTINCT ON ("o"."id") "o"."id", "o"."name", "o"."billing_email"::text, '', '', coalesce("o"."country_code", "store"."country_code"), 1, now(), now()
FROM "platform"."organizations" "o"
JOIN "platform"."stores" "store" ON "store"."organization_id" = "o"."id"
ORDER BY "o"."id", "store"."created_at";
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "platform"."billing_details" TO sb_runtime;
--> statement-breakpoint
GRANT SELECT, UPDATE ("value") ON "platform"."billing_counters" TO sb_runtime;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ("status", "paid_at", "voided_at", "period_start", "period_end") ON "platform"."billing_invoices" TO sb_runtime;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ("status", "updated_at") ON "platform"."billing_payments" TO sb_runtime;
--> statement-breakpoint
GRANT SELECT, INSERT ON "platform"."billing_credits" TO sb_runtime;
