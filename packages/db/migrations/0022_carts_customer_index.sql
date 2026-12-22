-- sb:no-transaction
-- A customer's saved carts, for the merge on sign-in (P4.3.5). The table exists, so its index is
-- built concurrently, outside a transaction (infrastructure §6.3).
SET lock_timeout = '5s';
--> statement-breakpoint
CREATE INDEX CONCURRENTLY "carts_store_id_customer_id_idx" ON "tenant"."carts" USING btree ("store_id","customer_id");
