-- The plan catalog managed without a release (P7-WP1; BIL-001). A plan's version never changes: a
-- new price or limit is a new version, which the runtime role may now insert; it may change only who
-- sees a version. The catalog starts in rials (decisions D1 and D5, 2026-12-26); the prices are
-- placeholders until the owner sets them, as data.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
GRANT INSERT ON "platform"."plans" TO sb_runtime;
--> statement-breakpoint
GRANT UPDATE ("visibility", "updated_at") ON "platform"."plans" TO sb_runtime;
--> statement-breakpoint
-- The same entitlements as version 1; IRR has two minor digits, so 4,900,000 rials are 490000000.
INSERT INTO "platform"."plans" ("code", "name", "version", "price_monthly_amount", "price_annual_amount", "currency_code", "entitlements", "visibility", "provider_refs", "created_at", "updated_at")
SELECT "old"."code", "old"."name", 2, "new"."monthly", "new"."annual", 'IRR', "old"."entitlements", "old"."visibility", '{}'::jsonb, now(), now()
FROM "platform"."plans" "old"
JOIN (VALUES
  ('starter', 490000000::bigint, 4900000000::bigint),
  ('growth', 1290000000, 12900000000),
  ('pro', 3900000000, 39000000000),
  ('enterprise', 0, 0)
) AS "new" ("code", "monthly", "annual") ON "new"."code" = "old"."code"
WHERE "old"."version" = 1
ON CONFLICT ("code", "version") DO NOTHING;
--> statement-breakpoint
-- Nobody has paid for version 1: every store is still trialing, and moves to the same plan's new
-- version.
UPDATE "platform"."subscriptions" "s"
SET "plan_id" = "new"."id", "updated_at" = now()
FROM "platform"."plans" "old"
JOIN "platform"."plans" "new" ON "new"."code" = "old"."code" AND "new"."version" = 2
WHERE "s"."plan_id" = "old"."id" AND "old"."version" = 1 AND "s"."status" = 'trialing';
--> statement-breakpoint
UPDATE "platform"."plans" SET "visibility" = 'legacy', "updated_at" = now() WHERE "version" = 1;
