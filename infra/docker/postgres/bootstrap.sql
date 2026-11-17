-- Idempotent bootstrap of the local database server (P0-WP2; data model §1.1).
--
-- `pnpm infra:up` and `pnpm infra:bootstrap` pipe this file to psql as the superuser, connected
-- to the `postgres` maintenance database, after setting these psql variables:
--   db_name, migrator_password, runtime_password, system_password
-- Running it again changes nothing, so it is safe after every start.

SET client_min_messages = warning;

-- Roles -------------------------------------------------------------------------------------
SELECT format('CREATE ROLE %I', role_name)
  FROM unnest(ARRAY['sb_migrator', 'sb_runtime', 'sb_system']) AS role_name
 WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = role_name)
\gexec

-- Owns every object and runs the migrations.
ALTER ROLE sb_migrator WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
  PASSWORD :'migrator_password';
-- The api and worker processes, for all request and tenant-job work: subject to row-level security.
ALTER ROLE sb_runtime WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
  PASSWORD :'runtime_password';
-- Cross-store system jobs and the platform console, through a separate data source.
ALTER ROLE sb_system WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS
  PASSWORD :'system_password';

-- Database ----------------------------------------------------------------------------------
SELECT format('CREATE DATABASE %I OWNER sb_migrator', :'db_name')
 WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = :'db_name')
\gexec

ALTER DATABASE :"db_name" OWNER TO sb_migrator;
REVOKE ALL ON DATABASE :"db_name" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db_name" TO sb_runtime, sb_system;

\connect :"db_name"
SET client_min_messages = warning;

-- Extensions the data model relies on: case-insensitive text (emails, handles, discount codes),
-- trigram indexes (product titles), and GIN indexes that begin with store_id.
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS btree_gin;

-- Schemas: platform is the control plane, tenant the data plane ----------------------------
CREATE SCHEMA IF NOT EXISTS platform AUTHORIZATION sb_migrator;
CREATE SCHEMA IF NOT EXISTS tenant AUTHORIZATION sb_migrator;
ALTER SCHEMA platform OWNER TO sb_migrator;
ALTER SCHEMA tenant OWNER TO sb_migrator;
GRANT USAGE ON SCHEMA platform, tenant TO sb_runtime, sb_system;

-- Privileges on the tables and sequences the migrator creates from now on -------------------
-- tenant: both roles read and write; row-level security confines sb_runtime to one store.
ALTER DEFAULT PRIVILEGES FOR ROLE sb_migrator IN SCHEMA tenant
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO sb_runtime, sb_system;
ALTER DEFAULT PRIVILEGES FOR ROLE sb_migrator IN SCHEMA tenant
  GRANT USAGE, SELECT ON SEQUENCES TO sb_runtime, sb_system;
-- platform: sb_system only. sb_runtime is granted each platform table it needs, in the migration
-- that creates the table (data model §1.1).
ALTER DEFAULT PRIVILEGES FOR ROLE sb_migrator IN SCHEMA platform
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO sb_system;
ALTER DEFAULT PRIVILEGES FOR ROLE sb_migrator IN SCHEMA platform
  GRANT USAGE, SELECT ON SEQUENCES TO sb_system;

-- One-line summary for the report of the infra command ---------------------------------------
SELECT format(
  'database %s; roles %s; schemas %s; extensions %s',
  current_database(),
  (SELECT string_agg(rolname || CASE WHEN rolbypassrls THEN ' (bypasses RLS)' ELSE '' END,
                     ', ' ORDER BY rolname)
     FROM pg_roles WHERE rolname IN ('sb_migrator', 'sb_runtime', 'sb_system')),
  (SELECT string_agg(nspname, ', ' ORDER BY nspname)
     FROM pg_namespace WHERE nspname IN ('platform', 'tenant')),
  (SELECT string_agg(extname || ' ' || extversion, ', ' ORDER BY extname)
     FROM pg_extension WHERE extname <> 'plpgsql')
);
