-- API tokens of a store and their use by day (P8-WP1; ADR-026). Written by drizzle-kit; the lock
-- timeout and the forced row-level security were added by hand.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "tenant"."api_token_usage" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"api_token_id" uuid NOT NULL,
	"day" date NOT NULL,
	"operation_id" text NOT NULL,
	"requests" integer NOT NULL,
	"refused" integer NOT NULL,
	"rate_limited" integer NOT NULL,
	"failed" integer NOT NULL,
	CONSTRAINT "api_token_usage_store_id_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "api_token_usage_store_id_api_token_id_day_operation_id_key" UNIQUE("store_id","api_token_id","day","operation_id"),
	CONSTRAINT "api_token_usage_counts_check" CHECK (requests >= refused + rate_limited + failed and least(refused, rate_limited, failed) >= 0)
);
--> statement-breakpoint
ALTER TABLE "tenant"."api_token_usage" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant"."api_token_usage" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "tenant"."api_tokens" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"store_id" uuid NOT NULL,
	"name" text NOT NULL,
	"permissions" text[] NOT NULL,
	"token_hash" text NOT NULL,
	"hint" text NOT NULL,
	"previous_token_hash" text,
	"previous_expires_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"last_used_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "api_tokens_store_id_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "api_tokens_token_hash_check" CHECK (token_hash ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "api_tokens_previous_check" CHECK ((previous_token_hash is null) = (previous_expires_at is null)),
	CONSTRAINT "api_tokens_permissions_check" CHECK (cardinality(permissions) > 0)
);
--> statement-breakpoint
ALTER TABLE "tenant"."api_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant"."api_tokens" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant"."api_token_usage" ADD CONSTRAINT "api_token_usage_api_token_fk" FOREIGN KEY ("store_id","api_token_id") REFERENCES "tenant"."api_tokens"("store_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "api_tokens_store_id_token_hash_key" ON "tenant"."api_tokens" USING btree ("store_id","token_hash");--> statement-breakpoint
CREATE INDEX "api_tokens_store_id_previous_token_hash_idx" ON "tenant"."api_tokens" USING btree ("store_id","previous_token_hash") WHERE previous_token_hash is not null;--> statement-breakpoint
CREATE POLICY "store_isolation" ON "tenant"."api_token_usage" AS PERMISSIVE FOR ALL TO public USING (store_id = (select tenant.current_store_id())) WITH CHECK (store_id = (select tenant.current_store_id()));--> statement-breakpoint
CREATE POLICY "store_isolation" ON "tenant"."api_tokens" AS PERMISSIVE FOR ALL TO public USING (store_id = (select tenant.current_store_id())) WITH CHECK (store_id = (select tenant.current_store_id()));
