-- Exports of the audit log as bulk jobs (P7-WP5, P7.5.5).
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE "tenant"."bulk_jobs" DROP CONSTRAINT "bulk_jobs_kind_check";--> statement-breakpoint
ALTER TABLE "tenant"."bulk_jobs" ADD CONSTRAINT "bulk_jobs_kind_check" CHECK (kind in ('product_import', 'product_export', 'inventory_import', 'inventory_export', 'customer_import', 'customer_export', 'order_export', 'audit_export')) NOT VALID;--> statement-breakpoint
ALTER TABLE "tenant"."bulk_jobs" VALIDATE CONSTRAINT "bulk_jobs_kind_check";
