-- sb:no-transaction
-- For the checkout (P4-WP7): carts whose payment is over, what a cart holds in stock, and the
-- discounts an order used. The tables exist, so their indexes are built concurrently, outside a
-- transaction (infrastructure §6.3).
SET lock_timeout = '5s';
--> statement-breakpoint
CREATE INDEX CONCURRENTLY "carts_store_id_locked_until_idx" ON "tenant"."carts" USING btree ("store_id","locked_until") WHERE status = 'locked';--> statement-breakpoint
CREATE INDEX CONCURRENTLY "discount_redemptions_store_id_order_id_idx" ON "tenant"."discount_redemptions" USING btree ("store_id","order_id");--> statement-breakpoint
CREATE INDEX CONCURRENTLY "inventory_reservations_store_id_cart_id_idx" ON "tenant"."inventory_reservations" USING btree ("store_id","cart_id") WHERE status = 'active';
