-- Roles of a store's own (P8-WP7; IDN-012): deleted ones stay for the invitations that name them.
-- Written by drizzle-kit; the lock timeout was added by hand. 0073 makes the index of their names.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "platform"."roles" ADD COLUMN "deleted_at" timestamp with time zone;
