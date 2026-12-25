-- sb:no-transaction
-- The drafts that publish themselves (P6-WP8, CAT-012). The table exists, so its index is built
-- concurrently, outside a transaction (infrastructure §6.3).
SET lock_timeout = '5s';
--> statement-breakpoint
CREATE INDEX CONCURRENTLY "products_store_id_publish_at_idx" ON "tenant"."products" USING btree ("store_id","publish_at") WHERE publish_at is not null and deleted_at is null;
