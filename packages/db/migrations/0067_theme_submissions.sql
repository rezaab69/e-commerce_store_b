-- Themes that partners send for review (P8-WP4; THM-016; ADR-028). Written by drizzle-kit; the lock
-- timeout and the grant were added by hand.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "platform"."theme_submissions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"version" text NOT NULL,
	"manifest" jsonb NOT NULL,
	"files" jsonb NOT NULL,
	"status" text NOT NULL,
	"assigned_to" uuid,
	"note" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "theme_submissions_status_check" CHECK (status in ('waiting', 'reviewing', 'accepted', 'returned', 'replaced')),
	CONSTRAINT "theme_submissions_decided_check" CHECK ((status in ('accepted', 'returned')) = (decided_at is not null and note is not null)),
	CONSTRAINT "theme_submissions_documents_check" CHECK (jsonb_typeof(manifest) = 'object' and jsonb_typeof(files) = 'object')
);
--> statement-breakpoint
ALTER TABLE "platform"."theme_submissions" ADD CONSTRAINT "theme_submissions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "platform"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."theme_submissions" ADD CONSTRAINT "theme_submissions_assigned_to_users_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "platform"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "theme_submissions_one_open_per_slug_idx" ON "platform"."theme_submissions" USING btree ("slug") WHERE status in ('waiting', 'reviewing');--> statement-breakpoint
CREATE INDEX "theme_submissions_status_created_at_idx" ON "platform"."theme_submissions" USING btree ("status","created_at","id");--> statement-breakpoint
CREATE INDEX "theme_submissions_organization_id_idx" ON "platform"."theme_submissions" USING btree ("organization_id","created_at");--> statement-breakpoint
-- A decided submission stays: the next version is compared with it.
GRANT SELECT, INSERT, UPDATE ON "platform"."theme_submissions" TO sb_runtime;
