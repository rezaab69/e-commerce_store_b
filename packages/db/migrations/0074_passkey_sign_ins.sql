-- Passkeys in the sign-in history (P8-WP7; IDN-011). Written by drizzle-kit; the lock timeout and NOT
-- VALID were added by hand.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "platform"."sign_ins" DROP CONSTRAINT "sign_ins_method_check";--> statement-breakpoint
ALTER TABLE "platform"."sign_ins" ADD CONSTRAINT "sign_ins_method_check" CHECK (method in ('password', 'app_code', 'recovery_code', 'external', 'passkey')) NOT VALID;--> statement-breakpoint
ALTER TABLE "platform"."sign_ins" VALIDATE CONSTRAINT "sign_ins_method_check";
