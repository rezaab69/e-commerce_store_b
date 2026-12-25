-- Email templates and branding (P6-WP6)
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE "tenant"."notification_templates" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"type" text NOT NULL,
	"locale" text NOT NULL,
	"subject" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "notification_templates_store_id_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "notification_templates_store_id_type_locale_key" UNIQUE("store_id","type","locale"),
	CONSTRAINT "notification_templates_subject_check" CHECK (subject !~ '[[:cntrl:]]')
);
--> statement-breakpoint
ALTER TABLE "tenant"."notification_templates" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tenant"."notification_templates" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tenant"."email_messages" ADD COLUMN "locale" text;
--> statement-breakpoint
ALTER TABLE "tenant"."notification_preferences" ADD COLUMN "low_stock" boolean;
--> statement-breakpoint
CREATE POLICY "store_isolation" ON "tenant"."notification_templates" AS PERMISSIVE FOR ALL TO public USING (store_id = (select tenant.current_store_id())) WITH CHECK (store_id = (select tenant.current_store_id()));
