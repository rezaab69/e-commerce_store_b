-- Apps, their installations and tokens, partners and development stores (P8-WP3; API-006; ADR-027).
-- Written by drizzle-kit; the lock timeout, the forced row-level security, the tag and the grants were
-- added by hand.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "tenant"."app_codes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"redirect_url" text NOT NULL,
	"code_challenge" text NOT NULL,
	"permissions" text[] NOT NULL,
	"granted_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	CONSTRAINT "app_codes_store_id_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "app_codes_store_id_code_hash_key" UNIQUE("store_id","code_hash")
);
--> statement-breakpoint
ALTER TABLE "tenant"."app_codes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant"."app_codes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "tenant"."app_installations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"permissions" text[] NOT NULL,
	"installed_by" uuid NOT NULL,
	"installed_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"last_used_at" timestamp with time zone,
	"uninstalled_at" timestamp with time zone,
	CONSTRAINT "app_installations_store_id_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "app_installations_permissions_check" CHECK (cardinality(permissions) > 0)
);
--> statement-breakpoint
ALTER TABLE "tenant"."app_installations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant"."app_installations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "tenant"."app_tokens" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"app_installation_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"replaced_at" timestamp with time zone,
	CONSTRAINT "app_tokens_store_id_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "app_tokens_store_id_token_hash_key" UNIQUE("store_id","token_hash"),
	CONSTRAINT "app_tokens_kind_check" CHECK (kind in ('access', 'refresh')),
	CONSTRAINT "app_tokens_replaced_check" CHECK (replaced_at is null or kind = 'refresh')
);
--> statement-breakpoint
ALTER TABLE "tenant"."app_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant"."app_tokens" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "platform"."apps" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"store_id" uuid,
	"name" text NOT NULL,
	"permissions" text[] NOT NULL,
	"redirect_urls" text[] NOT NULL,
	"embed_url" text,
	"events_url" text,
	"event_topics" text[] NOT NULL,
	"secret_encrypted" "bytea" NOT NULL,
	"secret_key_id" text NOT NULL,
	"secret_hint" text NOT NULL,
	"previous_secret_encrypted" "bytea",
	"previous_secret_key_id" text,
	"previous_secret_expires_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "apps_kind_check" CHECK ((kind = 'custom' and store_id is not null) or (kind = 'partner' and store_id is null)),
	CONSTRAINT "apps_permissions_check" CHECK (cardinality(permissions) > 0),
	CONSTRAINT "apps_previous_check" CHECK ((previous_secret_encrypted is null) = (previous_secret_key_id is null) and (previous_secret_encrypted is null) = (previous_secret_expires_at is null))
);
--> statement-breakpoint
CREATE TABLE "platform"."partners" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"contact_email" "citext" NOT NULL,
	"website_url" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tenant"."webhooks" ALTER COLUMN "secret_encrypted" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant"."webhooks" ALTER COLUMN "secret_key_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "platform"."stores" ADD COLUMN "is_development" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant"."webhooks" ADD COLUMN "app_installation_id" uuid;--> statement-breakpoint
ALTER TABLE "tenant"."app_tokens" ADD CONSTRAINT "app_tokens_app_installation_fk" FOREIGN KEY ("store_id","app_installation_id") REFERENCES "tenant"."app_installations"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."apps" ADD CONSTRAINT "apps_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "platform"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."apps" ADD CONSTRAINT "apps_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "platform"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."partners" ADD CONSTRAINT "partners_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "platform"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "app_installations_store_id_app_id_key" ON "tenant"."app_installations" USING btree ("store_id","app_id") WHERE uninstalled_at is null;--> statement-breakpoint
CREATE INDEX "app_tokens_store_id_app_installation_id_idx" ON "tenant"."app_tokens" USING btree ("store_id","app_installation_id");--> statement-breakpoint
CREATE INDEX "apps_organization_id_idx" ON "platform"."apps" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "apps_store_id_idx" ON "platform"."apps" USING btree ("store_id");--> statement-breakpoint
ALTER TABLE "tenant"."webhooks" ADD CONSTRAINT "webhooks_app_installation_fk" FOREIGN KEY ("store_id","app_installation_id") REFERENCES "tenant"."app_installations"("store_id","id") ON DELETE cascade ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "tenant"."webhooks" VALIDATE CONSTRAINT "webhooks_app_installation_fk";--> statement-breakpoint
ALTER TABLE "platform"."stores" ADD CONSTRAINT "stores_development_check" CHECK (not is_development or launched_at is null) NOT VALID;--> statement-breakpoint
ALTER TABLE "platform"."stores" VALIDATE CONSTRAINT "stores_development_check";--> statement-breakpoint
ALTER TABLE "tenant"."webhooks" ADD CONSTRAINT "webhooks_secret_check" CHECK ((secret_encrypted is null) = (secret_key_id is null) and (secret_encrypted is null) = (app_installation_id is not null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "tenant"."webhooks" VALIDATE CONSTRAINT "webhooks_secret_check";--> statement-breakpoint
CREATE POLICY "store_isolation" ON "tenant"."app_codes" AS PERMISSIVE FOR ALL TO public USING (store_id = (select tenant.current_store_id())) WITH CHECK (store_id = (select tenant.current_store_id()));--> statement-breakpoint
CREATE POLICY "store_isolation" ON "tenant"."app_installations" AS PERMISSIVE FOR ALL TO public USING (store_id = (select tenant.current_store_id())) WITH CHECK (store_id = (select tenant.current_store_id()));--> statement-breakpoint
CREATE POLICY "store_isolation" ON "tenant"."app_tokens" AS PERMISSIVE FOR ALL TO public USING (store_id = (select tenant.current_store_id())) WITH CHECK (store_id = (select tenant.current_store_id()));--> statement-breakpoint
COMMENT ON COLUMN "platform"."partners"."contact_email" IS 'pii';--> statement-breakpoint
-- An app is marked as deleted, never removed: stores name the apps they had.
GRANT SELECT, INSERT, UPDATE ON "platform"."apps", "platform"."partners" TO sb_runtime;
