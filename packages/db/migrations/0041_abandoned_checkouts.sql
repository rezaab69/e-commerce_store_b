-- P6-WP3: which carts were abandoned, and what became of the email that brings their shoppers back (CHK-010).
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE "tenant"."email_messages" DROP CONSTRAINT "email_messages_type_check";
--> statement-breakpoint
ALTER TABLE "tenant"."carts" ADD COLUMN "recovery_email" text;
--> statement-breakpoint
ALTER TABLE "tenant"."carts" ADD COLUMN "recovery_token_hash" text;
--> statement-breakpoint
ALTER TABLE "tenant"."carts" ADD COLUMN "recovery_opened_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "tenant"."carts" ADD CONSTRAINT "carts_recovery_email_check" CHECK (recovery_email in ('queued', 'sent', 'failed', 'no_consent', 'not_needed', 'off')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "tenant"."carts" VALIDATE CONSTRAINT "carts_recovery_email_check";
--> statement-breakpoint
ALTER TABLE "tenant"."carts" ADD CONSTRAINT "carts_recovery_token_hash_check" CHECK (recovery_token_hash ~ '^[0-9a-f]{64}$') NOT VALID;
--> statement-breakpoint
ALTER TABLE "tenant"."carts" VALIDATE CONSTRAINT "carts_recovery_token_hash_check";
--> statement-breakpoint
ALTER TABLE "tenant"."email_messages" ADD CONSTRAINT "email_messages_type_check" CHECK (type in ('order_confirmation', 'shipping_confirmation', 'shipping_update', 'order_cancelled', 'order_refunded', 'sign_in_code', 'staff_new_order', 'staff_contact_message', 'abandoned_checkout')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "tenant"."email_messages" VALIDATE CONSTRAINT "email_messages_type_check";
