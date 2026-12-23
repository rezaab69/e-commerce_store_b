-- sb:no-transaction
-- What an order took from the stock, for its cancellation (P4-WP8). The table exists, so its index
-- is built concurrently, outside a transaction (infrastructure §6.3).
SET lock_timeout = '5s';
--> statement-breakpoint
CREATE INDEX CONCURRENTLY "inventory_movements_store_id_reference_id_idx" ON "tenant"."inventory_movements" USING btree ("store_id","reference_id") WHERE reference_id is not null;
