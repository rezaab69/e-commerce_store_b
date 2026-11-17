-- Foundations that later migrations rely on (data model §1.3, §1.5). Written by hand.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint

-- The store of the current transaction, set by withStore() with
-- set_config('app.store_id', …, true). Without it the result is NULL, so every tenant policy
-- fails closed: no row is visible or writable.
CREATE FUNCTION tenant.current_store_id() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(current_setting('app.store_id', true), '')::uuid $$;
--> statement-breakpoint

-- Creates the missing monthly partitions of a range-partitioned table, from the month of
-- first_month on, named <table>_y<YYYY>m<MM>, with bounds in UTC. Returns how many it created.
-- SECURITY DEFINER: creating a partition needs the parent's owner (sb_migrator); sb_system runs
-- it from the scheduled maintenance job.
CREATE FUNCTION platform.create_monthly_partitions(parent regclass, first_month date, months integer)
  RETURNS integer
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  SET timezone = 'UTC'
  AS $$
DECLARE
  parent_schema name;
  parent_name name;
  month_start date := date_trunc('month', first_month)::date;
  partition_name text;
  created integer := 0;
BEGIN
  SELECT n.nspname, c.relname INTO parent_schema, parent_name
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE c.oid = parent AND c.relkind = 'p';
  IF parent_name IS NULL THEN
    RAISE EXCEPTION '% is not a partitioned table', parent;
  END IF;
  FOR i IN 1 .. months LOOP
    partition_name := format('%s_y%sm%s', parent_name, to_char(month_start, 'YYYY'), to_char(month_start, 'MM'));
    IF to_regclass(format('%I.%I', parent_schema, partition_name)) IS NULL THEN
      EXECUTE format(
        'CREATE TABLE %I.%I PARTITION OF %I.%I FOR VALUES FROM (%L) TO (%L)',
        parent_schema, partition_name, parent_schema, parent_name,
        month_start::timestamptz, (month_start + interval '1 month')::date::timestamptz
      );
      created := created + 1;
    END IF;
    month_start := (month_start + interval '1 month')::date;
  END LOOP;
  RETURN created;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION platform.create_monthly_partitions(regclass, date, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION platform.create_monthly_partitions(regclass, date, integer) TO sb_system;
