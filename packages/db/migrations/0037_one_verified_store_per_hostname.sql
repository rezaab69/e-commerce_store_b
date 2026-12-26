-- A hostname is no longer taken by whoever asks first, but by whoever proves it (P5-WP7, DOM-004):
-- the indexes of 0036 hold that, so the old constraint and an index they cover go.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE "platform"."domains" DROP CONSTRAINT "domains_hostname_key";--> statement-breakpoint
DROP INDEX "platform"."domains_store_id_idx";