-- sb:no-transaction
-- The list of abandoned checkouts (P6-WP3). The table exists, so its index is built concurrently, outside
-- a transaction (infrastructure §6.3).
SET lock_timeout = '5s';
--> statement-breakpoint
CREATE INDEX CONCURRENTLY "carts_store_id_abandoned_notified_at_idx" ON "tenant"."carts" USING btree ("store_id","abandoned_notified_at","id") WHERE abandoned_notified_at is not null;