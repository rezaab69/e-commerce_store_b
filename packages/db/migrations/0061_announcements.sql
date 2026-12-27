-- Announcements to everybody who runs a store, the onboarding emails, and who does not want them
-- (P7-WP9). Written by drizzle-kit; the lock timeout and the grants were added by hand.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "platform"."announcements" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tone" text NOT NULL,
	"texts" jsonb NOT NULL,
	"url" text,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "announcements_tone_check" CHECK (tone in ('info', 'warning')),
	CONSTRAINT "announcements_texts_check" CHECK (jsonb_typeof(texts -> 'en') = 'object')
);
--> statement-breakpoint
CREATE TABLE "platform"."onboarding_emails" (
	"store_id" uuid NOT NULL,
	"step" text NOT NULL,
	"queued_at" timestamp with time zone NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "onboarding_emails_pkey" PRIMARY KEY("store_id","step"),
	CONSTRAINT "onboarding_emails_step_check" CHECK (step in ('welcome', 'first_product', 'launch', 'first_order'))
);
--> statement-breakpoint
ALTER TABLE "platform"."users" ADD COLUMN "tips_stopped_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "platform"."announcements" ADD CONSTRAINT "announcements_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "platform"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."onboarding_emails" ADD CONSTRAINT "onboarding_emails_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "platform"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "announcements_created_at_idx" ON "platform"."announcements" USING btree ("created_at","id");--> statement-breakpoint
-- Only the worker's system role writes and reads which onboarding emails were sent.
GRANT SELECT, INSERT, UPDATE ON "platform"."announcements" TO sb_runtime;
