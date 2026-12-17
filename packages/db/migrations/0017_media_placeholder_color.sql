-- An image's color on average, shown in its place while it loads (P3.8.4). The column is new and
-- empty; its check is still added without a scan and validated on its own (infrastructure §6.3).
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE "tenant"."media" ADD COLUMN "placeholder_color" text;
--> statement-breakpoint
ALTER TABLE "tenant"."media" ADD CONSTRAINT "media_placeholder_color_check" CHECK (placeholder_color is null or placeholder_color ~ '^#[0-9a-f]{6}$') NOT VALID;
--> statement-breakpoint
ALTER TABLE "tenant"."media" VALIDATE CONSTRAINT "media_placeholder_color_check";
