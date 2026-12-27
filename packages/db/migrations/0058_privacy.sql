-- Privacy (P7-WP6). Retention (P7.6.3): months of the audit logs, the outbox and the visits are dropped
-- once they are older than security §9 keeps them. Erasure (P7.6.1): what is append-only can be
-- emptied of a person, and in no other way changed. Written by hand.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint

-- Drops the monthly partitions of `parent` that end at or before `before`, and returns their names.
-- SECURITY DEFINER, as `create_monthly_partitions`: only the parent's owner may drop them. The
-- newest months cannot be dropped whatever is asked for, a year of them for an audit log, so that
-- nobody who holds the system role can remove what was done lately.
CREATE FUNCTION platform.drop_monthly_partitions(parent regclass, before timestamptz)
  RETURNS SETOF text
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  SET timezone = 'UTC'
  SET lock_timeout = '5s'
  AS $$
DECLARE
  parent_schema name;
  parent_name name;
  newest timestamptz;
  month record;
BEGIN
  SELECT n.nspname, c.relname INTO parent_schema, parent_name
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE c.oid = parent AND c.relkind = 'p' AND n.nspname IN ('platform', 'tenant');
  IF parent_name IS NULL THEN
    RAISE EXCEPTION '% is not a partitioned table of the platform', parent;
  END IF;
  newest := least(before, now() - CASE parent_name WHEN 'audit_logs' THEN interval '12 months' ELSE interval '30 days' END);
  FOR month IN
    SELECT c.relname AS name,
           (to_date(substring(c.relname FROM '_y(\d{4}m\d{2})$'), 'YYYY"m"MM') + interval '1 month')::date::timestamptz AS ends_at
      FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
     WHERE i.inhparent = parent AND c.relname ~ '_y\d{4}m\d{2}$'
     ORDER BY c.relname
  LOOP
    IF month.ends_at <= newest THEN
      EXECUTE format('DROP TABLE %I.%I', parent_schema, month.name);
      RETURN NEXT month.name;
    END IF;
  END LOOP;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION platform.drop_monthly_partitions(regclass, timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION platform.drop_monthly_partitions(regclass, timestamptz) TO sb_system;
--> statement-breakpoint

-- Order timelines and refunds are append-only for sb_runtime. An erasure empties what people wrote
-- in them, and this is all it can do: no text can be put in. SECURITY DEFINER with the store's
-- policy, which is forced on the owner as well.
CREATE FUNCTION tenant.erase_order_texts(order_ids uuid[])
  RETURNS void
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    UPDATE tenant.order_events SET message = NULL
     WHERE store_id = tenant.current_store_id() AND order_id = ANY (order_ids) AND message IS NOT NULL;
    UPDATE tenant.refunds SET note = ''
     WHERE store_id = tenant.current_store_id() AND order_id = ANY (order_ids) AND note <> '';
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION tenant.erase_order_texts(uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION tenant.erase_order_texts(uuid[]) TO sb_runtime;
--> statement-breakpoint

-- Cuts the visits in which orders were placed from the orders, after which nothing tells whose they
-- were. The visits stay counted.
CREATE FUNCTION tenant.erase_visit_links(order_ids uuid[])
  RETURNS void
  LANGUAGE sql
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    UPDATE tenant.analytics_events SET visitor_id = NULL, cart_id = NULL, order_id = NULL
     WHERE store_id = tenant.current_store_id()
       AND session_id IN (
         SELECT session_id FROM tenant.analytics_events
          WHERE store_id = tenant.current_store_id() AND order_id = ANY (order_ids));
  $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION tenant.erase_visit_links(uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION tenant.erase_visit_links(uuid[]) TO sb_runtime;
--> statement-breakpoint

-- The personal data of tables added since Phase 4; `personal-data.int.test.ts` accounts for each.
COMMENT ON COLUMN "platform"."abuse_reports"."reporter_email" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "platform"."abuse_reports"."details" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "platform"."billing_details"."legal_name" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "platform"."billing_details"."email" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "platform"."billing_details"."tax_id" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "platform"."billing_details"."address" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "platform"."billing_invoices"."buyer" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "platform"."sign_ins"."ip" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "platform"."sign_ins"."user_agent" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "platform"."staff_sessions"."ip" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "platform"."staff_sessions"."user_agent" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "platform"."user_identities"."email" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "platform"."user_identities"."subject" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "tenant"."analytics_events"."visitor_id" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "tenant"."cart_lines"."properties" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "tenant"."carts"."attributes" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "tenant"."carts"."note" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "tenant"."customer_events"."message" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "tenant"."customers"."tags" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "tenant"."discount_redemptions"."email" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "tenant"."draft_orders"."customer_name" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "tenant"."draft_orders"."email" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "tenant"."draft_orders"."message" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "tenant"."form_submissions"."email" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "tenant"."form_submissions"."payload" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "tenant"."fulfillments"."tracking_number" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "tenant"."fulfillments"."tracking_url" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "tenant"."metafield_values"."value" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "tenant"."reviews"."author_name" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "tenant"."reviews"."body" IS 'pii';
--> statement-breakpoint
COMMENT ON COLUMN "tenant"."reviews"."title" IS 'pii';
