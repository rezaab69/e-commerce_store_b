-- What apps add to the pages of a store, and what a store agreed to and switched on (P8-WP6;
-- API-008; ADR-030). Written by drizzle-kit; the lock timeout was added by hand.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "tenant"."app_codes" ADD COLUMN "extensions" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant"."app_installations" ADD COLUMN "extensions" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant"."app_installations" ADD COLUMN "active_extensions" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "platform"."app_submissions" ADD COLUMN "extensions" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "platform"."apps" ADD COLUMN "extensions" jsonb DEFAULT '[]'::jsonb NOT NULL;
