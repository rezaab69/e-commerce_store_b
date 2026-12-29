-- sb:no-transaction
-- A store names each role of its own once (P8-WP7; IDN-012).
SET lock_timeout = '5s';
--> statement-breakpoint
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "roles_store_id_name_key" ON "platform"."roles" USING btree ("store_id",lower("name")) WHERE store_id is not null and deleted_at is null;
