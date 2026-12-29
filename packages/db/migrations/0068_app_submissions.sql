-- Apps that partners send to be listed in the marketplace (P8-WP5; API-009; ADR-029). Written by
-- drizzle-kit; the lock timeout and the grant were added by hand.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "platform"."app_submissions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"app_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"tagline" text NOT NULL,
	"description" text NOT NULL,
	"category" text NOT NULL,
	"install_url" text NOT NULL,
	"support_email" text NOT NULL,
	"privacy_url" text NOT NULL,
	"permissions" text[] NOT NULL,
	"event_topics" text[] NOT NULL,
	"status" text NOT NULL,
	"assigned_to" uuid,
	"note" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "app_submissions_status_check" CHECK (status in ('waiting', 'reviewing', 'accepted', 'returned', 'replaced', 'withdrawn')),
	CONSTRAINT "app_submissions_decided_check" CHECK (status not in ('accepted', 'returned') or (decided_at is not null and note is not null)),
	CONSTRAINT "app_submissions_permissions_check" CHECK (cardinality(permissions) > 0)
);
--> statement-breakpoint
ALTER TABLE "platform"."app_submissions" ADD CONSTRAINT "app_submissions_app_id_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "platform"."apps"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."app_submissions" ADD CONSTRAINT "app_submissions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "platform"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."app_submissions" ADD CONSTRAINT "app_submissions_assigned_to_users_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "platform"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "app_submissions_one_open_per_app_idx" ON "platform"."app_submissions" USING btree ("app_id") WHERE status in ('waiting', 'reviewing');--> statement-breakpoint
CREATE UNIQUE INDEX "app_submissions_one_listing_per_app_idx" ON "platform"."app_submissions" USING btree ("app_id") WHERE status = 'accepted';--> statement-breakpoint
CREATE INDEX "app_submissions_status_created_at_idx" ON "platform"."app_submissions" USING btree ("status","created_at","id");--> statement-breakpoint
CREATE INDEX "app_submissions_organization_id_idx" ON "platform"."app_submissions" USING btree ("organization_id","created_at");--> statement-breakpoint
-- Rows stay: what was reviewed, and by whom, is a record.
GRANT SELECT, INSERT, UPDATE ON "platform"."app_submissions" TO sb_runtime;
