-- sb:no-transaction
-- Whom a subscription belongs to, what it changes to, and which periods end soon (P7-WP2). The table
-- exists, so its indexes are built concurrently, outside a transaction (infrastructure §6.3).
SET lock_timeout = '5s';
--> statement-breakpoint
CREATE INDEX CONCURRENTLY "subscriptions_next_plan_id_idx" ON "platform"."subscriptions" USING btree ("next_plan_id");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY "subscriptions_organization_id_idx" ON "platform"."subscriptions" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY "subscriptions_current_period_end_idx" ON "platform"."subscriptions" USING btree ("current_period_end");
