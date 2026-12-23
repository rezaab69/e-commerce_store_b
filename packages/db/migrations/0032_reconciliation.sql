-- sb:no-transaction
-- Money that no order has claimed (P4-WP12, reconciliation): the platform looks for it every five
-- minutes, across every store, and there are few such rows at any time. The table exists, so its index is
-- built concurrently, outside a transaction (infrastructure §6.3).
SET lock_timeout = '5s';
--> statement-breakpoint
CREATE INDEX CONCURRENTLY "transactions_store_id_processed_at_unclaimed_idx" ON "tenant"."transactions" USING btree ("store_id","processed_at") WHERE order_id IS NULL AND status = 'success';
