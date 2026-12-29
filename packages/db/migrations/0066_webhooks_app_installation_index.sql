-- sb:no-transaction
-- One subscription for each app in a store (P8-WP3; ADR-027).
SET lock_timeout = '5s';
--> statement-breakpoint
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "webhooks_store_id_app_installation_id_key" ON "tenant"."webhooks" USING btree ("store_id","app_installation_id") WHERE app_installation_id is not null;
