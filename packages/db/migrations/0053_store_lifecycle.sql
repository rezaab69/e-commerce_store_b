-- P7-WP3: what happens to a store that is not paid for, and to one that was closed (BIL-005,
-- TEN-006, TEN-009).
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "platform"."subscriptions" ADD COLUMN "past_due_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "platform"."subscriptions" ADD COLUMN "last_reminder" text;--> statement-breakpoint
ALTER TABLE "platform"."subscriptions" ADD COLUMN "next_look_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "platform"."stores" ADD COLUMN "suspended_by" text;--> statement-breakpoint
ALTER TABLE "platform"."stores" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
-- Until now a trial that was over went on. Nobody was told, so each of them starts again.
UPDATE "platform"."subscriptions"
   SET "trial_ends_at" = now() + interval '14 days'
 WHERE "status" = 'trialing' AND "trial_ends_at" < now() + interval '14 days';--> statement-breakpoint
UPDATE "platform"."subscriptions"
   SET "past_due_at" = now()
 WHERE "status" = 'past_due';--> statement-breakpoint
UPDATE "platform"."subscriptions"
   SET "next_look_at" = now()
 WHERE "status" <> 'canceled';--> statement-breakpoint
-- Only staff suspended stores until now.
UPDATE "platform"."stores" SET "suspended_by" = 'platform' WHERE "status" = 'suspended';--> statement-breakpoint
ALTER TABLE "platform"."subscriptions" ADD CONSTRAINT "subscriptions_past_due_check" CHECK (status <> 'past_due' or past_due_at is not null) NOT VALID;--> statement-breakpoint
ALTER TABLE "platform"."subscriptions" VALIDATE CONSTRAINT "subscriptions_past_due_check";--> statement-breakpoint
ALTER TABLE "platform"."stores" ADD CONSTRAINT "stores_suspended_by_check" CHECK ((suspended_by is null or (suspended_by in ('billing', 'platform') and status in ('suspended', 'closed'))) and (status <> 'suspended' or suspended_by is not null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "platform"."stores" VALIDATE CONSTRAINT "stores_suspended_by_check";--> statement-breakpoint
ALTER TABLE "platform"."stores" ADD CONSTRAINT "stores_deleted_at_check" CHECK (deleted_at is null or status = 'closed') NOT VALID;--> statement-breakpoint
ALTER TABLE "platform"."stores" VALIDATE CONSTRAINT "stores_deleted_at_check";
