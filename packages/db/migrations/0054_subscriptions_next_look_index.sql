-- sb:no-transaction
-- The subscriptions the worker looks at next (P7-WP3), in place of those by the end of the period.
SET lock_timeout = '5s';
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "subscriptions_next_look_at_idx" ON "platform"."subscriptions" USING btree ("next_look_at");--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "platform"."subscriptions_current_period_end_idx";
