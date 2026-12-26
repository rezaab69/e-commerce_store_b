-- sb:no-transaction
-- Orders whose payment is held (P6-WP7, PAY-009). The table exists, so its index is built
-- concurrently, outside a transaction (infrastructure §6.3).
SET lock_timeout = '5s';
--> statement-breakpoint
CREATE INDEX CONCURRENTLY "orders_store_id_authorized_idx" ON "tenant"."orders" USING btree ("store_id","placed_at") WHERE financial_status = 'authorized';
