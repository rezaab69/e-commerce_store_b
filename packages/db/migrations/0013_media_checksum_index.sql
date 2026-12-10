-- sb:no-transaction
-- Imports reuse an image the store already has, found by its checksum (P2-WP7). The media table
-- exists, so its index is built concurrently, outside a transaction (infrastructure §6.3).
SET lock_timeout = '5s';
--> statement-breakpoint
CREATE INDEX CONCURRENTLY "media_store_id_checksum_idx" ON "tenant"."media" USING btree ("store_id","checksum") WHERE status = 'ready' and deleted_at is null;
