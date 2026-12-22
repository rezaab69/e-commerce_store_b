-- Corrections to the cart tables of 0018 (P4-WP2). A line keeps the price the shopper last saw, and
-- a price may be up to 999,999,999,999 minor units (`AMOUNT_MAX`), which `integer` cannot hold: the
-- column becomes `bigint`, as the catalog's prices are. The table came with the same release, so
-- rewriting it takes no time. The columns that hold a shopper's personal data get their tag (data
-- model §1.4).
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE "tenant"."cart_lines" ALTER COLUMN "seen_price_amount" SET DATA TYPE bigint;
--> statement-breakpoint
COMMENT ON COLUMN "tenant"."carts"."email" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "tenant"."carts"."phone" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "tenant"."carts"."shipping_address" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "tenant"."carts"."billing_address" IS 'pii';
