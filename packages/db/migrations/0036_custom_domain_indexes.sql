-- sb:no-transaction
-- Several stores may ask for one hostname, and one can be verified there (P5-WP7, DOM-004). The table
-- exists, so its indexes are built concurrently, outside a transaction (infrastructure §6.3). The
-- next migration drops the constraint they replace.
SET lock_timeout = '5s';
--> statement-breakpoint
CREATE UNIQUE INDEX CONCURRENTLY "domains_store_id_hostname_key" ON "platform"."domains" USING btree ("store_id","hostname");--> statement-breakpoint
CREATE UNIQUE INDEX CONCURRENTLY "domains_one_verified_per_hostname_idx" ON "platform"."domains" USING btree ("hostname") WHERE verification_status = 'verified';--> statement-breakpoint
CREATE INDEX CONCURRENTLY "domains_next_check_at_idx" ON "platform"."domains" USING btree ("next_check_at") WHERE next_check_at is not null;