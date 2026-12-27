-- The list of who waits for an invitation to sign up (P7-WP10). Written by drizzle-kit; the lock
-- timeout, the tag and the grants were added by hand.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "platform"."waitlist" (
	"id" uuid PRIMARY KEY NOT NULL,
	"email" "citext" NOT NULL,
	"locale" text NOT NULL,
	"asked_at" timestamp with time zone NOT NULL,
	"invited_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX "waitlist_email_key" ON "platform"."waitlist" USING btree ("email");--> statement-breakpoint
CREATE INDEX "waitlist_waiting_idx" ON "platform"."waitlist" USING btree ("asked_at","id") WHERE invited_at IS NULL;--> statement-breakpoint
COMMENT ON COLUMN "platform"."waitlist"."email" IS 'pii';--> statement-breakpoint
-- The API takes requests and the console invites; only the worker's system role deletes.
GRANT SELECT, INSERT, UPDATE ON "platform"."waitlist" TO sb_runtime;
