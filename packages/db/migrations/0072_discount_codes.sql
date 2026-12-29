-- Batches of unique discount codes (P8-WP7; DSC-007). Written by drizzle-kit; the lock timeout, the
-- forced row-level security and NOT VALID were added by hand.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "tenant"."discount_code_batches" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"discount_id" uuid NOT NULL,
	"prefix" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "discount_code_batches_store_id_id_key" UNIQUE("store_id","id")
);
--> statement-breakpoint
ALTER TABLE "tenant"."discount_code_batches" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant"."discount_code_batches" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "tenant"."discount_codes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"discount_id" uuid NOT NULL,
	"code" "citext" NOT NULL,
	CONSTRAINT "discount_codes_store_id_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "discount_codes_store_id_code_key" UNIQUE("store_id","code")
);
--> statement-breakpoint
ALTER TABLE "tenant"."discount_codes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant"."discount_codes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant"."discount_redemptions" ADD COLUMN "code_id" uuid;--> statement-breakpoint
ALTER TABLE "tenant"."discounts" ADD COLUMN "unique_codes" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant"."discount_code_batches" ADD CONSTRAINT "discount_code_batches_discount_fk" FOREIGN KEY ("store_id","discount_id") REFERENCES "tenant"."discounts"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant"."discount_codes" ADD CONSTRAINT "discount_codes_batch_fk" FOREIGN KEY ("store_id","batch_id") REFERENCES "tenant"."discount_code_batches"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant"."discount_codes" ADD CONSTRAINT "discount_codes_discount_fk" FOREIGN KEY ("store_id","discount_id") REFERENCES "tenant"."discounts"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "discount_code_batches_store_id_discount_id_idx" ON "tenant"."discount_code_batches" USING btree ("store_id","discount_id");--> statement-breakpoint
CREATE INDEX "discount_codes_store_id_batch_id_idx" ON "tenant"."discount_codes" USING btree ("store_id","batch_id");--> statement-breakpoint
CREATE INDEX "discount_codes_store_id_discount_id_idx" ON "tenant"."discount_codes" USING btree ("store_id","discount_id");--> statement-breakpoint
ALTER TABLE "tenant"."discount_redemptions" ADD CONSTRAINT "discount_redemptions_code_fk" FOREIGN KEY ("store_id","code_id") REFERENCES "tenant"."discount_codes"("store_id","id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "tenant"."discount_redemptions" VALIDATE CONSTRAINT "discount_redemptions_code_fk";--> statement-breakpoint
ALTER TABLE "tenant"."discount_redemptions" ADD CONSTRAINT "discount_redemptions_store_id_code_id_key" UNIQUE("store_id","code_id");--> statement-breakpoint
ALTER TABLE "tenant"."discounts" ADD CONSTRAINT "discounts_unique_codes_check" CHECK (NOT unique_codes OR code IS NULL) NOT VALID;--> statement-breakpoint
ALTER TABLE "tenant"."discounts" VALIDATE CONSTRAINT "discounts_unique_codes_check";--> statement-breakpoint
CREATE POLICY "store_isolation" ON "tenant"."discount_code_batches" AS PERMISSIVE FOR ALL TO public USING (store_id = (select tenant.current_store_id())) WITH CHECK (store_id = (select tenant.current_store_id()));--> statement-breakpoint
CREATE POLICY "store_isolation" ON "tenant"."discount_codes" AS PERMISSIVE FOR ALL TO public USING (store_id = (select tenant.current_store_id())) WITH CHECK (store_id = (select tenant.current_store_id()));
