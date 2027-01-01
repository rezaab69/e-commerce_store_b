# Data Model

> **Status:** Baseline v1.0 · **Date:** 2026-11-15 · **Related:** [System architecture](01-system-architecture.md) · [Commerce flows](06-commerce-flows.md) · [Engineering standards](../engineering/01-engineering-standards.md)

PostgreSQL is the only system of record. This document fixes the conventions every table follows and catalogs the tables of the v1 scope. Column lists name the columns that matter for design; exact types and the full list live in `packages/db` once implemented, and that code is then authoritative for detail while this document stays authoritative for rules and structure.

## 1. Conventions

### 1.1 Schemas and roles

| Schema | Contains | Tenant-scoped |
| --- | --- | --- |
| `platform` | Control plane: users, organizations, store registry, domains, plans, subscriptions, theme catalog, flags, outbox | No (application-level authorization) |
| `tenant` | Data plane: everything a store owns | Yes — `store_id` + forced row-level security on every table |

| Database role | Used by | Privileges |
| --- | --- | --- |
| `sb_migrator` | Migration job only | Owns all objects; DDL |
| `sb_runtime` | API and worker for all request and tenant-job work | DML on `tenant.*` and on the `platform.*` tables it needs; **cannot bypass row-level security** |
| `sb_system` | Cross-store system jobs of the worker and `pnpm platform`, through a separate data source; never the API, the platform console's routes included | DML with `BYPASSRLS`; importable only by designated system code (enforced by lint rule) |

The roles, both schemas, the extensions these conventions rely on (`citext`, `pg_trgm`, `btree_gin`) and the default privileges are created before the first migration runs. Default privileges give `sb_runtime` and `sb_system` DML on every table the migrator creates in `tenant`, and `sb_system` alone DML on those in `platform`; each migration that creates a `platform` table `sb_runtime` needs grants it explicitly. Locally, `pnpm infra:up` does all this with `infra/docker/postgres/bootstrap.sql`.

### 1.2 Keys and identifiers

- Primary key: `id uuid primary key default uuidv7()` — time-ordered, index-friendly, globally unique.
- Public APIs expose identifiers as **TypeIDs**: `<prefix>_<base32 of the UUID>`, for example `prod_01jcz7m3k8e4rt5v6w7x8y9zab`. The prefix is presentation only; the database stores the plain UUID. Prefixes are listed in §2.
- Human-facing numbers (order numbers, invoice numbers) come from `tenant.store_counters`, never from sequences shared between stores.

### 1.3 Tenant column and isolation

Every `tenant.*` table has `store_id uuid not null`, a unique constraint on `(store_id, id)`, and this policy:

```sql
CREATE FUNCTION tenant.current_store_id() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(current_setting('app.store_id', true), '')::uuid $$;

ALTER TABLE tenant.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant.products FORCE ROW LEVEL SECURITY;

CREATE POLICY store_isolation ON tenant.products
  USING      (store_id = (SELECT tenant.current_store_id()))
  WITH CHECK (store_id = (SELECT tenant.current_store_id()));
```

- The setting is transaction-local: `SELECT set_config('app.store_id', $1, true)` is the first statement of every tenant transaction. Without it the function returns `NULL`, the comparison is never true, and no row is visible or writable — the policy **fails closed**.
- The `(SELECT …)` wrapper lets the planner evaluate the function once per statement instead of once per row.
- **Composite foreign keys** carry the tenant: a child references `(store_id, parent_id) → parent (store_id, id)`, so a row can never point at another store's parent even if application code is wrong.

```sql
ALTER TABLE tenant.product_variants
  ADD CONSTRAINT product_variants_product_fk
  FOREIGN KEY (store_id, product_id) REFERENCES tenant.products (store_id, id);
```

- A migration lint fails the build if a `tenant.*` table lacks `store_id`, the unique constraint, forced row-level security, the policy, or uses a single-column foreign key to another tenant table.
- **Partitioned tenant tables.** PostgreSQL requires every unique constraint of a partitioned table to include its partition key. Such a table therefore has the key `(store_id, id, <partition key>)`, for example `(store_id, id, occurred_at)` for `audit_logs`; the lint and the database check accept that form. Nothing references a partitioned table by foreign key: its rows are append-only records, not parents.

### 1.4 Column conventions

| Topic | Rule |
| --- | --- |
| Naming | `snake_case`; plural table names; foreign keys `<entity>_id`; booleans `is_…`/`has_…` or a clear adjective |
| Timestamps | `created_at`, `updated_at` as `timestamptz`, always UTC. Business times are explicit (`placed_at`, `published_at`) |
| Soft delete | `deleted_at` only where history must keep referring to the row (products, variants, customers). Everything else is hard-deleted |
| Concurrency | `version integer not null default 1` on aggregates edited by several staff (products, collections, orders, discounts, templates, pages); incremented on every update |
| Money | `<name>_amount bigint` in minor units. Tables that hold money for a transaction also hold `currency_code char(3)`. Catalog prices are in the store's currency. Never `numeric` or `float` for money |
| Rates | `numeric(9,6)` for tax rates; basis points (`integer`) for percentages that are configuration |
| Enumerations | `text` with a `CHECK` constraint — simpler to evolve than enum types |
| Case-insensitive text | `citext` for emails, handles and discount codes |
| JSON | `jsonb` only for documents whose shape is owned by a schema in `packages/contracts` (templates, settings, address and rate snapshots). Never for data that is filtered, joined or aggregated |
| Arrays | `text[]` for small tag-like sets (tags, option values, country lists), with a GIN index where filtered |
| Personal data | Columns holding personal data carry a `pii` comment tag, used by export, erasure and log-redaction tooling |

### 1.5 Indexing, partitioning and retention

- Every index on a tenant table starts with `store_id`. Unique constraints include it: `(store_id, handle)`, `(store_id, number)`.
- List screens index `(store_id, <filter>, <sort> desc, id)` to support cursor pagination.
- Under forced row-level security only **leakproof** operators become index conditions: equality and range comparisons of `uuid`, text, numbers and timestamps (`=`, `<`, `>`) do. `ILIKE`, array containment (`@>`), and functions such as `lower()` do not; PostgreSQL will not evaluate them ahead of the store policy. A filter that uses them is applied to the rows the store's `(store_id, <sort>, id)` index walks, and reads at most the store's rows. So text search and tag filters in admin lists get no GIN or trigram index: it would only ever serve as one more `store_id` index (measured in P2-WP2 on the 10,000-product store). An exact filter that belongs in an index is written with a leakproof operator on a stored, normalized column.
- Append-only, high-volume tables are range-partitioned by month from the start: `audit_logs`, `outbox_events`, `analytics_events`. `email_messages` is not (P4-WP10): its unique `dedupe_key` must hold for good, and a unique index of a partitioned table holds only within a month. Its old rows are deleted nightly, store by store. Old partitions are dropped according to the retention schedule in [Security & compliance §9](07-security-and-compliance.md#9-data-retention).
- Partitions come from `platform.create_monthly_partitions(table, from, months)`, the only way `sb_system` can add them. A migration creates the first twelve months, and the worker's daily job `scheduled.partitions` keeps every range-partitioned table of `platform` and `tenant` covered for this month and the next twelve (system architecture §10.2). The function revokes every privilege of `sb_runtime` on each new partition, so the runtime role reaches rows only through the parent and its grants. A partition of a `tenant` table gets forced row-level security and the `store_isolation` policy too.
- `orders` and `order_lines` are not partitioned in v1. The planned path, when they exceed roughly 100 million rows, is hash partitioning by `store_id`.

## 2. Identifier prefixes

| Entity | Prefix | Entity | Prefix | Entity | Prefix |
| --- | --- | --- | --- | --- | --- |
| User | `usr` | Customer | `cus` | Theme instance | `thi` |
| Organization | `org` | Customer address | `addr` | Template | `tpl` |
| Store | `store` | Cart | `cart` | Page | `page` |
| Domain | `dom` | Cart line | `cl` | Blog / article | `blog` / `art` |
| Role | `role` | Payment session | `ps` | Menu / menu item | `menu` / `mi` |
| Invitation | `inv` | Order | `ord` | Bulk job | `job` |
| Plan / subscription | `plan` / `sub` | Order line | `ol` | Event | `evt` |
| Product | `prod` | Transaction | `txn` | Shipping zone / rate | `sz` / `sr` |
| Variant | `var` | Fulfillment | `ful` | Tax rate | `tax` |
| Collection | `col` | Refund | `rfnd` | API token | `tok` |
| Media | `med` | Discount | `disc` | Webhook | `wh` · `whd` (delivery) |
| Location | `loc` | Theme | `theme` | App (P8) | `app` |
| API request (not stored; `X-Request-Id`) | `req` | Session (merchant and staff) | `ses` | Publishable key | `pkey` |
| Payment method | `pm` | Order timeline entry | `oev` | Email of the log | `msg` |
| Policy | `pol` | Theme revision | `trev` | Preview link | `pvl` |
| Redirect | `rdr` | Form submission | `fsub` | Customer timeline entry | `cev` |
| Customer segment | `seg` | Draft order | `dord` | Pickup place / delivery area | `dopt` |
| Field of custom data | `mfd` | Product review | `rev` | Invoice of the platform | `binv` |
| Audit log entry | `aud` | Sign-in of the history | `sin` | External account | `xac` |
| Visit to a store's admin | `imp` | Abuse report | `abr` | Announcement | `ann` |
| Installation of an app | `apin` | Theme submission | `tsub` | App submission | `asub` |
| Passkey | `pky` | Batch of discount codes | `dcb` | Payment dispute | `pdp` |
| Saved view of a list | `view` | Saved section | `ssec` | | |

## 3. Control plane (`platform` schema)

```mermaid
erDiagram
    USER ||--o{ SESSION : has
    USER ||--o{ ORGANIZATION_MEMBER : joins
    ORGANIZATION ||--o{ ORGANIZATION_MEMBER : has
    ORGANIZATION ||--o{ STORE : owns
    STORE ||--o{ STORE_MEMBER : grants
    USER ||--o{ STORE_MEMBER : holds
    ROLE ||--o{ STORE_MEMBER : "assigned to"
    STORE ||--o{ DOMAIN : "served at"
    STORE ||--o| SUBSCRIPTION : "billed by"
    PLAN ||--o{ SUBSCRIPTION : prices
    THEME ||--o{ THEME_VERSION : releases
```

| Table | Key columns | Constraints and notes |
| --- | --- | --- |
| `users` | `email` (citext), `email_verified_at`, `password_hash`, `name`, `locale`, `status` (`active`, `disabled`), `last_sign_in_at`, `tips_stopped_at` (said no to the onboarding emails) | Unique `email`. Merchant and staff identities only — shoppers are `tenant.customers`. `password_hash` is an Argon2id PHC string carrying its parameters. Whether MFA is on follows from `user_mfa` |
| `sessions` | `user_id`, `token_hash`, `ip` (inet), `user_agent`, `last_seen_at`, `expires_at`, `revoked_at`, `authenticated_at`, `mfa_at`, `pending_until`, `impersonation_id` | Unique `token_hash`: the hex SHA-256 of the cookie's token. `expires_at` is the absolute lifetime; the idle timeout is measured from `last_seen_at`, written at most every five minutes. `authenticated_at` is the last proof of who is there, for step-up; `mfa_at` when the second factor was given; a session with `pending_until` waits for it and opens nothing. `impersonator_staff_id` arrives with P7-WP4 |
| `user_mfa` | `user_id`, `secret_encrypted`, `secret_key_id`, `created_at`, `confirmed_at`, `last_step` | The authenticator app, one per account. Nothing is asked before `confirmed_at`. `last_step` rises with a conditional update, so no code works twice |
| `mfa_recovery_codes` | `user_id`, `code_hash`, `created_at`, `used_at` | Unique `(user_id, code_hash)`: an HMAC under the app's secret. Used once, by a conditional update |
| `passkeys` | `user_id`, `credential_id`, `public_key`, `counter`, `transports`, `name`, `is_synced`, `last_used_at` | Unique `credential_id`. The public half only: the private key never leaves the person's device (P8-WP7) |
| `passkey_challenges` | `challenge_hash`, `purpose` (`create`, `prove`), `user_id`, `expires_at` | Taken once, by deleting the row; the nightly cleanup takes the rest |
| `user_identities` | `user_id`, `issuer`, `subject`, `email`, `created_at` | Unique `(issuer, subject)`. The runtime may not update a row |
| `known_devices` | `user_id`, `token_hash`, `created_at`, `last_seen_at` | Unique `(user_id, token_hash)`. Browsers by their cookie |
| `legal_acceptances` | `document` (`terms`, `privacy`, `dpa`), `version`, `user_id`, `organization_id` (of a `dpa` only), `accepted_at`, `ip`, `user_agent` | Who accepted which text (DAT-003); the runtime can add a row, and neither change nor delete one |
| `sign_ins` | `user_id`, `outcome` (`succeeded`, `wrong_password`, `wrong_code`), `method` (`password`, `app_code`, `recovery_code`, `external`, `passkey`), `ip`, `user_agent`, `occurred_at` | The history its owner sees; the runtime may not update a row |
| `auth_tokens` | `user_id`, `kind` (`email_verification`, `password_reset`), `token_hash`, `expires_at`, `used_at` | Single use: consumed by a conditional update, and a newer token of the same kind retires the older ones. Unique `token_hash` (SHA-256) |
| `organizations` | `name`, `owner_user_id`, `billing_email`, `country_code`, `mfa_required`, `status` (`active`, `suspended`, `closed`) | Created with its owner's account, in the sign-up transaction (TEN-001) |
| `partners` | `organization_id`, `name`, `contact_email` (citext), `website_url` | The partner profile of an organization (PLT-009; P8-WP3): what merchants see before they install something of it, and what opens development stores. One per organization |
| `apps` | `organization_id`, `kind` (`custom`, `partner`), `store_id`, `name`, `permissions text[]`, `redirect_urls text[]`, `embed_url`, `events_url`, `event_topics text[]`, `extensions` (JSON: kind, handle, name, address, consent), `secret_encrypted`, `secret_key_id`, `secret_hint`, `previous_secret_*`, `created_by`, `deleted_at` | Apps that organizations register (P8-WP3; ADR-027). `CHECK`: a custom app names its one store, a partner's none. The secret is sealed for its row, since it signs events and session tokens. Marked as deleted, never removed: stores name the apps they had |
| `organization_members` | `organization_id`, `user_id`, `role` (`owner`, `admin`, `member`) | Unique `(organization_id, user_id)`. At least one owner |
| `roles` | `store_id` (null for system presets), `key`, `name`, `permissions text[]`, `is_system` | Permission catalog is defined in contracts. The two system roles and the five staff presets are seeded once, as shared rows (`store_id` null), by migration `0004` from `ROLE_DEFINITIONS`. A store's own roles (P8-WP7) have its `store_id` and a unique name, case aside; a deleted one keeps its row (`deleted_at`) for the audit log |
| `stores` | `organization_id`, `handle` (citext), `name`, `status` (`trial`, `active`, `past_due`, `suspended`, `closed`), `country_code`, `currency_code`, `timezone`, `default_locale`, `cell_id`, `provisioned_at`, `launched_at`, `closed_at`, `status_changed_at`, `suspended_by` (`billing`, `platform`), `deleted_at`, `is_development` | Unique `handle` (rules and lifecycle in [system architecture §7.7](01-system-architecture.md#77-store-registry-and-lifecycle)). Identity, routing and lifecycle only; merchant-editable settings live in `tenant.store_settings`. `provisioned_at` is set once every provisioning step has run. The row outlives the store's data (`deleted_at`), so its handle is never given to another A development store (`is_development`, P8-WP3) is a partner's: free, on a trial without an end, and never launched (`CHECK`) |
| `store_members` | `store_id`, `user_id`, `role_id` | Unique `(store_id, user_id)` |
| `invitations` | `organization_id`, `store_id`, `email` (citext), `role_id`, `token_hash` (nullable until the worker sends the email), `invited_by`, `sent_at`, `expires_at`, `accepted_at`, `accepted_by`, `revoked_at` | Unique `token_hash`; one open invitation per `(store_id, email)` (partial unique index where neither accepted nor revoked). Valid for 7 days; resending replaces the token and renews the expiry |
| `domains` | `store_id`, `hostname` (citext), `kind` (`platform`, `custom`), `is_primary`, `verification_status` (`pending`, `verified`, `failed`), `verification_token`, `tls_status` (`pending`, `active`, `failed`), `provider_ref`, `problem`, `failing_since`, `next_check_at`, `verified_at`, `last_checked_at` | Unique `(store_id, hostname)`, and unique `hostname` among verified rows (P5-WP7): several stores may ask for a domain, and it goes to the one that proves it. One primary per store (partial unique index). `problem` says what is missing, since `failing_since`; the worker looks again at `next_check_at` (partial index). `provider_ref` is unused by the platform's own edge. The `platform` hostname `<handle>.<STORES_DOMAIN>` is written with the store, verified and active, since the wildcard certificate covers it |
| `publishable_keys` | `store_id`, `name`, `key`, `allowed_origins text[]` | Unique `key` (`pk_` and 32 characters), stored as it is: it identifies the store and protects nothing. Deleted with the store. The runtime role may read, insert and delete, never update (P3-WP3) |
| `plans` | `code`, `name`, `version`, `price_monthly_amount`, `price_annual_amount`, `currency_code`, `entitlements jsonb`, `visibility` (`public`, `hidden`, `legacy`), `provider_refs jsonb` | Unique `(code, version)`. `entitlements` holds every key of the vocabulary (`Entitlements` of the contracts); prices in minor units. Migration `0006` seeds version 1 of `starter`, `growth`, `pro` and `enterprise` in dollars; `0050` version 2 in rials, at placeholder prices, and makes version 1 `legacy`. A version never changes but for its `visibility`: `sb_runtime` may read and insert them, and update only `visibility` and `updated_at` |
| `subscriptions` | `store_id`, `organization_id`, `plan_id`, `status` (`trialing`, `active`, `past_due`, `canceled`), `billing_interval` (`month`, `year`; null while trialing), `trial_ends_at`, `current_period_start`, `current_period_end`, `anchor_day`, `cancel_at_period_end`, `next_plan_id`, `next_interval`, `past_due_at`, `last_reminder`, `next_look_at` | Unique `store_id`. Written with the store, trialing on the latest `growth` plan for 14 days; migration `0006` gave existing stores theirs. `anchor_day` (1 to 31) is the day of the month its periods end on, or the last of a shorter month. `next_…`: what the next period changes to. `past_due_at`: when the grace period began; `last_reminder`: the one sent last, so none is sent twice; `next_look_at`: when the worker has to look again. The platform is the record of it ([ADR-025](../adr/0025-platform-keeps-subscriptions.md)) |
| `billing_details` | `organization_id`, `legal_name`, `email`, `tax_id`, `address`, `country_code`, `version` | Primary key `organization_id`. Whom invoices are made out to (BIL-004); written with an organization's first store (P7-WP2) |
| `billing_invoices` | `number`, `organization_id`, `store_id`, `kind` (`start`, `renewal`, `upgrade`, `interval`), `status` (`open`, `paid`, `void`), `plan_id`, `plan_name`, `interval`, `period_start`, `period_end`, `currency_code`, `subtotal_amount`, `tax_percent`, `tax_amount`, `total_amount`, `credit_amount`, `due_amount`, `buyer jsonb`, `seller jsonb`, `issued_at`, `due_at`, `paid_at`, `voided_at` | What a store pays the platform. Unique `number`, and one `open` invoice per store. The database checks that total = subtotal + tax = credit + due. Never deleted; the runtime role may change only its status, dates of payment and withdrawal, and its period |
| `billing_payments` | `invoice_id`, `store_id`, `provider`, `ref`, `status` (`open`, `taking`, `paid`, `failed`), `amount`, `currency_code` | A page opened at the bank for an invoice. Unique `(provider, ref)`; one payment per invoice is `taking` at a time. Never deleted |
| `billing_credits` | `organization_id`, `amount`, `currency_code`, `reason`, `invoice_id` | What an organization has with the platform: the sum of its entries, below zero where credit was used. Append-only |
| `billing_counters` | `key` (`invoice_number`), `value` | One row, locked while an invoice is made, so that numbers have no gaps |
| `entitlement_overrides` | `store_id`, `key`, `value jsonb`, `reason`, `expires_at`, `created_by` | Unique `(store_id, key)`. Applies until `expires_at` (none: until removed); a key or value outside the vocabulary is ignored |
| `feature_flags` | `key`, `description`, `enabled`, `rules jsonb` | Unique `key` (`^[a-z][a-z0-9_.-]{1,63}$`). `rules` is null (everyone while enabled) or `{ stores?: uuid[], percentage?: 0–100, staff?: boolean }`; rules of another shape turn the flag off |
| `themes` | `slug`, `name`, `author`, `status` (`available`, `retired`) | Unique `slug`. Written by the registry sync, the first time a process of the new build needs the catalog (P3-WP2): the runtime role may read, insert and change the status (P7-WP4), never delete |
| `theme_versions` | `theme_id`, `version` (semver), `major`, `manifest jsonb`, `default_templates jsonb`, `status` (`released`, `withdrawn`), `released_at` | Unique `(theme_id, version)`. `default_templates` holds the document of every template type and section group, by key, that an install copies. A released version is never changed: the sync inserts the versions the build ships and reports, without overwriting, one recorded with another manifest. The runtime role may read and insert |
| `theme_submissions` | `organization_id`, `slug`, `name`, `version`, `manifest jsonb`, `files jsonb`, `status` (`waiting`, `reviewing`, `accepted`, `returned`, `replaced`), `note`, `assigned_to`, `decided_at` | A partner's theme sent for review (THM-016; P8-WP4, ADR-028): its source as text, at most 1,000,000 bytes. A slug belongs to the organization that first submitted it. Unique `slug` among those `waiting` or `reviewing`. Never deleted: the version accepted last is what the next one is compared with |
| `app_submissions` | `app_id`, `organization_id`, `name`, `tagline`, `description`, `category`, `install_url`, `support_email`, `privacy_url`, `permissions text[]`, `event_topics text[]`, `extensions`, `status` (`waiting`, `reviewing`, `accepted`, `returned`, `replaced`, `withdrawn`), `note`, `assigned_to`, `decided_at` | A partner's app sent for the marketplace (API-009; P8-WP5, ADR-029), as it was then. The `accepted` one is the listing, and the most that stores of others give the app. Unique `app_id` among those `waiting` or `reviewing`, and among those `accepted`. Never deleted |
| `platform_staff` | `user_id`, `role` (`support`, `finance`, `trust_safety`, `admin`), `is_active` | Unique `user_id`. Created in P1-WP7 for staff-only flags; `sb_runtime` only reads it, the platform CLI writes it (P1-WP9) |
| `staff_sessions` | `user_id`, `token_hash`, `ip`, `user_agent`, `created_at`, `last_seen_at`, `expires_at`, `pending_until`, `ended_at` | Unique `token_hash`. Sessions of the platform console, apart from `sessions` (P7-WP4): 8 hours, 30 minutes idle. `pending_until` while the second factor is not given |
| `impersonations` | `staff_user_id`, `store_id`, `reason`, `elevated`, `code_hash`, `code_expires_at`, `code_used_at`, `created_at`, `expires_at`, `ended_at` | A visit to a store's admin. Unique `code_hash`; at most 60 minutes, by a constraint. The runtime may only use the code and end the visit. Deleted with the store; the audit entries stay |
| `abuse_reports` | `store_id` (null when unknown or deleted), `category`, `url`, `details`, `reporter_email`, `source` (`staff`, `public`, `signal`), `signal_key` (unique, only of a signal), `filed_by`, `status` (`open`, `reviewing`, `resolved`), `assigned_to`, `outcome` (`dismissed`, `warned`, `suspended`, `closed`), `resolution`, `resolved_at` | Resolved exactly when it has an outcome, a resolution and a time. What was reported never changes |
| `daily_metrics` | `day`, `metric`, `currency_code` (empty for counts), `value`, `updated_at` | Primary key `(day, metric, currency_code)`. The platform's figures by UTC day, written by the worker; the runtime only reads them |
| `announcements` | `tone` (`info`, `warning`), `texts` (a title and a text per language; `en` always), `url`, `starts_at`, `ends_at`, `created_by` | What the admin shows everybody who runs a store (PLT-008), written in the console |
| `onboarding_emails` | `store_id`, `step` (`welcome`, `first_product`, `launch`, `first_order`), `queued_at`, `sent_at` | Primary key `(store_id, step)`: one of a kind for each store (P7-WP9). Only `sb_system` reads and writes it |
| `waitlist` | `email` (`pii`, unique), `locale`, `asked_at`, `invited_at` | Who asked to be let in while sign-up is by invitation, and who was invited (P7-WP10) |
| `audit_logs` | `organization_id`, `store_id`, `actor_type` (`user`, `staff`, `app`, `system`, `anonymous`), `actor_id`, `action`, `resource_type`, `resource_id`, `summary jsonb`, `ip`, `user_agent`, `request_id`, `occurred_at` | Organization-, account- and platform-level events, among them sign-ins and invitation acceptances. Primary key `(id, occurred_at)`. Append-only: `sb_runtime` may only insert and read. Partitioned monthly |
| `outbox_events` | `store_id` (nullable), `aggregate_type`, `aggregate_id`, `type`, `version`, `payload jsonb`, `actor_type`, `actor_id`, `occurred_at`, `claimed_until`, `published_at`, `published_to text[]` | Partial index on unpublished rows. `claimed_until` is a relay's lease; `published_to` lists the subscribers it was published to (system architecture §10.1). Partitioned monthly |
| `outbox_streams` | `subscriber`, `aggregate_type`, `aggregate_id`, `last_event_id`, `updated_at` | The last event of each aggregate published to each subscriber; deliveries follow it (system architecture §10.1). Primary key `(subscriber, aggregate_type, aggregate_id)` |
| `processed_events` | `consumer`, `event_id`, `processed_at` | Primary key `(consumer, event_id)` |
| `idempotency_keys` | `scope`, `key`, `request_hash`, `status` (`in_progress`, `completed`), `response_status`, `response_body jsonb`, `created_at`, `expires_at` | Unique `(scope, key)`. `scope` is `<surface>:<operationId>:<store or ->:<user:… or session:<sha256>>`; `request_hash` is the SHA-256 of the route, parameters, query and body. Rows expire after 24 h and are deleted nightly (`scheduled.idempotency_cleanup`); a claim (`in_progress`) older than two minutes was abandoned and may be taken over (API design §6.2) |
| `schema_migrations` | `tag`, `hash`, `applied_at` | Written by the migration runner of `packages/db`: one row per applied migration, with the file's SHA-256 |

## 4. Catalog and inventory (`tenant` schema)

```mermaid
erDiagram
    PRODUCT ||--o{ PRODUCT_OPTION : defines
    PRODUCT ||--|{ PRODUCT_VARIANT : has
    PRODUCT ||--o{ PRODUCT_MEDIA : shows
    MEDIA ||--o{ PRODUCT_MEDIA : "used in"
    COLLECTION ||--o{ COLLECTION_PRODUCT : contains
    PRODUCT ||--o{ COLLECTION_PRODUCT : "listed in"
    PRODUCT_VARIANT ||--o{ INVENTORY_LEVEL : "stocked as"
    LOCATION ||--o{ INVENTORY_LEVEL : holds
    PRODUCT_VARIANT ||--o{ INVENTORY_MOVEMENT : logs
    PRODUCT_VARIANT ||--o{ INVENTORY_RESERVATION : "held by"
```

| Table | Key columns | Constraints and notes |
| --- | --- | --- |
| `products` | `title`, `handle` (citext), `description_html`, `status` (`draft`, `active`, `archived`), `vendor`, `product_type`, `tags text[]`, `seo_title`, `seo_description`, `published_at` (when it first became active), `version`, `created_at`, `updated_at`, `deleted_at` | Unique `(store_id, handle)` among non-deleted rows, so deleting a product frees its handle. The list's sorts: `(store_id, updated_at, id)`, `(store_id, created_at, id)`, `(store_id, title, id)`, each among non-deleted rows. No index for tags or title search (§1.5). `description_html` is sanitized on write. `publish_at` is when a draft publishes itself (P6-WP8): only a draft has one (`CHECK`), and a partial index `(store_id, publish_at)` serves the job |
| `product_options` | `product_id`, `name`, `position`, `values text[]` | Unique `(store_id, product_id, position)`. At most three per product |
| `product_variants` | `product_id`, `title`, `option_values text[]`, `position`, `sku`, `barcode`, `price_amount`, `compare_at_amount`, `cost_amount`, `is_taxable`, `requires_shipping`, `weight_grams`, `inventory_tracked`, `inventory_policy` (`deny`, `continue`), `low_stock_threshold`, `media_id`, `deleted_at` | Unique `(store_id, product_id, option_values)` among non-deleted rows. Indexes `(store_id, product_id, position)`, `(store_id, sku)` and `(store_id, media_id)`. A product without options has one default variant, `Default` with no values. Amounts, the weight and the threshold are never negative. `media_id` is one of its product's media. A variant that leaves its product is soft-deleted, since orders may refer to it |
| `media` | `kind` (`image`, `video`, `file`), `status` (`pending`, `processing`, `ready`, `failed`), `failure_reason` (set exactly when failed), `storage_key`, `mime_type`, `byte_size`, `width`, `height`, `alt`, `focal_x`, `focal_y` (both or neither, each 0 to 1), `checksum`, `placeholder_color` (`#rrggbb`, an image's color on average, measured on inspection; P3.8.4), `original_filename`, `version`, `deleted_at` | Unique `(store_id, storage_key)`. Originals are private; public URLs are signed transform URLs. Soft-deleted; the nightly cleanup removes deleted and abandoned media (system architecture §12). Index `(store_id, checksum)` on ready, live media, by which imports reuse an image the store already has (P2-WP7) |
| `media_storage_usage` | `byte_size`, `media_count` | Unique `store_id`; never negative. Ready media only: moved in the transaction that makes media ready or deletes it |
| `product_media` | `product_id`, `media_id`, `position` | Unique `(store_id, product_id, media_id)`; index `(store_id, media_id)`, for deleting media in use (MED-003). Only ready images are attached. Deleting the media removes its rows, and those of deleted products, in the same transaction |
| `collections` | `title`, `handle` (citext), `description_html`, `kind` (`manual`, `automated`), `rules jsonb`, `rules_match` (`all`, `any`), `sort_order` (`manual`, `title_asc`, `title_desc`, `price_asc`, `price_desc`, `created_desc`, `created_asc`), `image_media_id`, `seo_title`, `seo_description`, `published_at`, `rules_revision`, `membership_revision`, `version`, `created_at`, `updated_at` | Unique `(store_id, handle)`. The list's sorts: `(store_id, updated_at, id)`, `(store_id, created_at, id)`, `(store_id, title, id)`; index `(store_id, image_media_id)` for deleting media in use (MED-003). `rules` is an array, empty for a manual collection and validated by the contract's rule schema; only a manual collection sorts `manual`. `rules_revision` moves when the rules or `rules_match` change; `membership_revision` is the revision the worker last matched (`0 ≤ membership_revision ≤ rules_revision`), so membership is pending while they differ. Deleted outright: its rows in `collection_products` go with it. `template_suffix` comes with themes (P3) |
| `collection_products` | `collection_id`, `product_id`, `source` (`manual`, `rule`), `position`, `created_at` | Unique `(store_id, collection_id, product_id)`; index `(store_id, product_id)`. `position` (from 1) is set exactly for `manual` rows. A manual collection's rows are replaced with it, at most 5,000; an automated collection's `rule` rows are a materialized result the worker maintains from product, stock and collection events (system architecture §10.1). Reads leave deleted products out; `product.deleted` removes their rows |
| `sample_records` | `product_id`, `collection_id` | Which products and collections are samples (P5-WP9), one of the two per row, deleted with it. Removing sample data takes exactly these |
| `locations` | `name`, `address jsonb`, `is_default`, `is_active` | One default per store (partial unique index on `store_id` where `is_default`), which is active. Inventory's provisioning step creates it, named `Default location`; further locations come in P9 |
| `inventory_levels` | `variant_id`, `location_id`, `on_hand`, `committed`, `reserved` | Unique `(store_id, variant_id, location_id)`; index `(store_id, location_id, variant_id)` for a location's list. `CHECK (committed >= 0 AND reserved >= 0)`. `available = on_hand − committed − reserved` is computed, not stored. Every live variant has a level of zero at the default location from the save that creates it; `on_hand` stays within ±1,000,000,000 |
| `inventory_movements` | `variant_id`, `location_id`, `kind` (`adjustment`, `sale`, `fulfillment`, `cancel`, `restock`), `on_hand_delta`, `committed_delta`, `reason`, `reference_type`, `reference_id`, `actor_type` (`user`, `staff`, `app`, `system`, `shopper`), `actor_id`, `created_at` | Append-only ledger: the runtime role may not update, delete or truncate it. The sum of deltas always equals the level. `reason` (`correction`, `received`, `returned`, `damaged`, `theft_or_loss`, `promotion`, `other`) is set exactly for adjustments; `actor_id` is null exactly for the system; at least one delta is non-zero. Indexes `(store_id, created_at, id)` and `(store_id, variant_id, created_at, id)` for the history, newest first |
| `inventory_reservations` | `variant_id`, `location_id`, `cart_id`, `payment_session_id`, `quantity`, `status` (`active`, `committed`, `released`, `expired`), `expires_at` | `quantity > 0`. Partial index `(store_id, expires_at)` where `status = 'active'` for the reaper (every tenant index starts with `store_id`). Written from P4 |
| `low_stock_notices` | `variant_id`, `digest_id`, `noticed_at` | A variant staff were told about, in which email (P6-WP8). Unique `(store_id, variant_id)`; the row goes when its stock is above the threshold again, so that the next fall is told |
| `search_index_queue` | `target_kind` (`product`, `collection`), `target_id`, `revision`, `enqueued_at` | The search module's changes not yet indexed (system architecture §11). Unique `(store_id, target_kind, target_id)`: a second change before the sync moves `revision` (`≥ 1`); index `(store_id, enqueued_at, id)` for the oldest first. No foreign key on `target_id`: collections are deleted outright, and their deletion must still be indexed. A sync deletes a row only at the revision it read |

## 5. Customers

| Table | Key columns | Constraints and notes |
| --- | --- | --- |
| `customers` | `email` (citext), `phone`, `first_name`, `last_name`, `locale`, `state` (`guest`, `registered`, `disabled`, `erased`), `accepts_email_marketing`, `marketing_consent_at`, `marketing_consent_source`, `tags text[]`, `note`, `orders_count`, `total_spent_amount`, `last_order_at`, `deleted_at` | Unique `(store_id, email)`. The same email in two stores is two unrelated customers. A newsletter sign-up creates a `guest` customer with consent. Aggregates are maintained from order events |
| `customer_addresses` | `customer_id`, `first_name`, `last_name`, `company`, `address1`, `address2`, `city`, `region_code`, `postal_code`, `country_code`, `phone`, `is_default` | Checked against its country (commerce flows §11.1), with the region by its ISO 3166-2 part. At most one default per customer, and 20 addresses (the API). The first is the default; when the default is deleted, the oldest left takes over |
| `customer_auth_codes` | `email`, `code_hash`, `expires_at`, `attempts`, `consumed_at` | One-time sign-in codes; ten-minute lifetime; five attempts; only the newest of an email counts. The hash is an HMAC, and null until the worker has made the code |
| `customer_sessions` | `customer_id`, `token_hash`, `ip`, `user_agent`, `expires_at`, `revoked_at` | Valid only on the store that issued them, for 30 days; the token is stored as its SHA-256 |
| `customer_events` | `customer_id`, `type` (`created`, `registered`, `subscribed`, `unsubscribed`, `account_disabled`, `account_enabled`, `order_placed`, `order_cancelled`, `order_refunded`, `comment`), `actor jsonb`, `message`, `data jsonb` (the consent's source, or the order), `created_at` | The customer's timeline (P6-WP1), append-only, newest first by `(store_id, customer_id, created_at, id)`. News of an order comes from its event and is written once |
| `customer_segments` | `name` (citext), `match` (`all`, `any`), `conditions jsonb`, `customers_count`, `counted_at` | A saved filter (P6-WP1), whose shape `packages/contracts` owns. Unique `(store_id, name)`; at most 200 per store and 10 conditions each. Nobody is stored as a member: a segment is asked of the customers. The count is made on saving and again every hour |

## 6. Selling: carts, payments, orders

```mermaid
erDiagram
    CUSTOMER ||--o{ CART : owns
    CART ||--o{ CART_LINE : contains
    CART ||--o{ PAYMENT_SESSION : "paid through"
    CART ||--o| ORDER : becomes
    CUSTOMER ||--o{ ORDER : places
    ORDER ||--|{ ORDER_LINE : contains
    ORDER ||--o{ ORDER_TAX_LINE : "taxed by"
    ORDER ||--o{ ORDER_DISCOUNT_LINE : "reduced by"
    ORDER ||--o{ ORDER_SHIPPING_LINE : "ships via"
    ORDER ||--o{ TRANSACTION : "settled by"
    ORDER ||--o{ FULFILLMENT : "shipped in"
    FULFILLMENT ||--|{ FULFILLMENT_LINE : includes
    ORDER ||--o{ REFUND : "refunded by"
    REFUND ||--o{ REFUND_LINE : covers
    ORDER ||--o{ ORDER_EVENT : records
    DISCOUNT ||--o{ DISCOUNT_REDEMPTION : "used in"
    ORDER ||--o{ DISCOUNT_REDEMPTION : applies
```

| Table | Key columns | Constraints and notes |
| --- | --- | --- |
| `carts` | `token_hash`, `customer_id`, `status` (`active`, `locked`, `completed`, `expired`), `currency_code`, `email`, `phone`, `shipping_address jsonb`, `billing_address jsonb`, `shipping_rate jsonb`, `discount_codes text[]`, `note`, `attributes jsonb`, `marketing_opt_in`, `attribution jsonb`, `checkout_started_at`, `completed_at`, `abandoned_notified_at`, `recovery_email`, `recovery_token_hash`, `recovery_opened_at`, `expires_at`, `locked_until`, `checkout_snapshot jsonb`, `is_prepared`, `fixed_shipping jsonb`, `version` | The cart is the checkout aggregate ([ADR-014](../adr/0001-foundational-decisions.md)). `locked` while a payment session is open: then, and only then, `locked_until` says when that payment ends and `checkout_snapshot` holds the order it would become. `token_hash` is the SHA-256 of the cart's token, in hexadecimal. `abandoned_notified_at` is when `checkout.abandoned` was recorded; the three `recovery_` columns say what became of its email, prove the link in it, and tell when its shopper came back (P6-WP3, commerce flows §3.1). `is_prepared`: the cart of a draft order, whose contents only staff change (P6-WP7, §4.3) |
| `cart_lines` | `cart_id`, `variant_id`, `quantity`, `properties jsonb`, `position`, `seen_price_amount`, `seen_available`, `product_title`, `variant_title`, `fixed_price_amount`, `custom jsonb` | `CHECK (quantity > 0)`. The `seen_*` columns and titles are what the shopper last saw: a difference from live data is a notice, told once (commerce flows §3), and a line no longer sold keeps its name and price. `variant_id` has no foreign key: a variant may go while a line still names it. A line of a prepared cart may have a price of its own, and `custom` when it is the merchant's own item |
| `payment_provider_configs` | `provider`, `mode` (`test`, `live`), `display_name`, `is_enabled`, `position`, `credentials_encrypted bytea`, `credentials_key_id`, `credentials_hint`, `settings jsonb` | Unique `(store_id, provider, mode)`, and one enabled per provider. Manual methods are `live` and have no credentials. Credentials are envelope-encrypted and never returned by any API; the hint is their last four characters |
| `payment_sessions` | `cart_id` (no foreign key: a payment outlives an old cart), `provider_config_id`, `provider`, `mode`, `provider_ref`, `status` (`pending`, `requires_action`, `authorized`, `captured`, `failed`, `canceled`, `expired`), `amount`, `currency_code`, `idempotency_key`, `redirect_url`, `error_code`, `risk_level` (`normal`, `elevated`, `high`), `risk_reasons text[]`, `expires_at`, `leased_until` | Unique `(store_id, provider, provider_ref)` and `(store_id, idempotency_key)`. `leased_until` serializes the work on a payment (commerce flows §5.2) |
| `payment_disputes` | `order_id` or `payment_session_id`, `provider`, `provider_ref`, `status` (`needs_response`, `under_review`, `won`, `lost`), `reason`, `amount`, `currency_code`, `respond_by`, `opened_at`, `closed_at` | A shopper asked their bank for the money back (PAY-010; P8-WP7). Of an order when staff recorded it, of a payment with the provider's reference when a provider reports it; unique `(store_id, provider, provider_ref)`. No money moves by a row |
| `payment_notifications` | `provider_config_id`, `provider`, `event_id`, `provider_ref`, `status` (`received`, `verified`, `processed`, `ignored`, `rejected`, `duplicate`), `payload`, `received_at`, `processed_at` | Unique `(store_id, provider_config_id, event_id)`. The body as it arrived, deleted after 90 days (security §9) |
| `orders` | `number`, `name`, `cart_id`, `customer_id`, `email`, `phone`, `currency_code`, `subtotal_amount`, `discount_total_amount`, `shipping_total_amount`, `tax_total_amount`, `total_amount`, `refunded_amount`, `taxes_included`, `financial_status`, `fulfillment_status`, `status` (`open`, `archived`, `cancelled`), `cancel_reason`, `cancelled_at`, `shipping_address jsonb`, `billing_address jsonb`, `note`, `tags text[]`, `channel`, `is_test`, `locale`, `attributes jsonb`, `calculation_version`, `payment_provider`, `payment_method_name`, `payment_instructions`, `payment_action` (`capture`, `void`), `status_token_hash`, `placed_at`, `version` | Unique `(store_id, number)`. Unique `(store_id, cart_id)` — the database guarantee behind exactly-once order creation. The payment method's name and instructions are those of the sale. Never deleted: the runtime role may not. `payment_action`: what was asked of a held payment and its provider has not answered (P6-WP7) |
| `order_lines` | `order_id`, `variant_id`, `product_id`, `title`, `variant_title`, `sku`, `quantity`, `unit_price_amount`, `subtotal_amount`, `discount_amount`, `tax_amount`, `total_amount`, `is_taxable`, `requires_shipping`, `weight_grams`, `properties jsonb`, `position`, `image_id`, `fulfilled_quantity`, `refunded_quantity`, `removed_quantity`, `is_custom` | Snapshot of the catalog at purchase time. `variant_id` is kept for reference but the line never depends on the live product. `removed_quantity`: refunded before it was sent, so no longer to send. `is_custom`: an item of the merchant's own in a draft order, without a product |
| `order_tax_lines` | `order_id`, `order_line_id` or `order_shipping_line_id`, `title`, `rate`, `amount`, `country_code`, `region_code` | One row per rate applied. `rate` is a fraction with six decimals, as in `tax_rates` |
| `order_discount_lines` | `order_id`, `discount_id`, `code`, `title`, `kind`, `target` (`line`, `order`, `shipping`), `amount` | Per-line allocation is stored in `order_lines.discount_amount` |
| `order_shipping_lines` | `order_id`, `title`, `code`, `amount`, `discount_amount`, `tax_amount`, `method` (`shipping`, `pickup`, `local_delivery`), `instructions` | The merchant's words of the sale on where and when to collect it (P6-WP7) |
| `transactions` | `order_id`, `payment_session_id`, `kind` (`authorization`, `capture`, `sale`, `refund`, `void`), `status` (`pending`, `success`, `failure`), `amount`, `currency_code`, `provider`, `provider_ref`, `parent_id`, `error_code`, `processed_at` | Unique `(store_id, provider, provider_ref, kind)`. Append-only: the application may change `order_id` alone, set when the order is placed. A partial index on `(store_id, processed_at)` of successful rows without an order finds payments without one (P4-WP12) |
| `fulfillments` | `order_id`, `location_id`, `status` (`pending`, `shipped`, `delivered`, `cancelled`), `tracking_company`, `tracking_number`, `tracking_url`, `shipped_at`, `delivered_at` | Written as `shipped`; the other states wait for a feature that needs them |
| `fulfillment_lines` | `fulfillment_id`, `order_line_id`, `quantity` | Sum per order line cannot exceed the ordered quantity |
| `refunds` | `order_id`, `status` (`pending`, `succeeded`, `failed`), `method` (`provider`, `manual`), `transaction_id`, `amount`, `shipping_amount`, `reason`, `note`, `error_code`, `created_by`, `settled_at` | Sum of refunds cannot exceed the captured amount. One pending refund per order (partial unique index). The runtime role may change the outcome only |
| `refund_lines` | `refund_id`, `order_line_id`, `quantity`, `amount`, `restock`, `location_id` | — |
| `draft_orders` | `number`, `cart_id`, `total_amount`, `item_count`, `email`, `customer_name`, `message`, `sent_at`, `order_id`, `created_by`, `version` | Orders staff put together (P6-WP7, commerce flows §4.3). What is in one is its cart's, which is `is_prepared`; the total, count and name are kept for the list. Unique `(store_id, number)` and `(store_id, cart_id)`; `order_id` once it is an order |
| `invoices` | `order_id`, `number`, `name`, `issued_at` | An order's invoice number and date, given once (ORD-006, P6-WP7). `number` only when the store numbers its invoices themselves. Unique `(store_id, order_id)` and `(store_id, number)` |
| `order_events` | `order_id`, `type`, `message`, `data jsonb`, `actor_type`, `actor_id` | The order timeline. Append-only |
| `store_counters` | `key` (`order_number`, `invoice_number`, `draft_number`), `value` | Primary key `(store_id, key)`. Incremented with a row lock inside the transaction of what gets the number, so there are no gaps |

## 7. Selling configuration

| Table | Key columns | Constraints and notes |
| --- | --- | --- |
| `store_settings` | `prices_include_tax`, `tax_shipping`, `order_number_prefix`, `order_number_suffix`, `weight_unit`, `is_test_mode`, `storefront_password_enabled`, `storefront_password_hash`, `general jsonb`, `checkout jsonb`, `customer_accounts jsonb`, `seo jsonb`, `tracking jsonb`, `reviews jsonb` | Exactly one row per store. Values used in calculations are typed columns; the rest are schema-validated documents. `general` holds `contactEmail`, `legalName`, `address` (`line1`, `line2`, `city`, `region`, `postalCode`) and `unitSystem` (`metric` or `imperial`, matching `weight_unit`); a missing part reads as empty, and a write merges into the document, so keys added later are kept. `seo` holds the home page's `homeTitle` and `homeDescription`; the storefront's password is an Argon2id hash and stays when it is turned off (P5-WP9). `is_test_mode` is not used: each payment method has its own mode, and whether the store takes real money follows from the methods that are on (P4-WP11). `version` covers the `general` group together with the store's name and time zone |
| `saved_views` | `list` (`products`, `orders`, `customers`), `name`, `query jsonb`, `created_by` | Views of the admin's lists, for the whole team (P8-WP7). Unique `(store_id, list, lower(name))`; at most 30 per list. `query` is the search of the list's address |
| `shipping_zones` | `name`, `countries text[]`, `regions jsonb`, `position` | A country belongs to at most one zone per store, kept by the API under a lock of the store. `regions` lists, by country, the regions shipped to (`{"US": ["CA"]}`); a country it does not name is shipped to whole. At most 50 zones |
| `delivery_options` | `kind` (`pickup`, `local_delivery`), `name`, `amount`, `instructions`, `country_code`, `region_code`, `cities text[]`, `postal_prefixes text[]`, `min_order_amount`, `is_active` | Ways to get an order without a parcel (FUL-004, P6-WP7). Only a delivery has an area, whose country is needed; at most 50 per store |
| `shipping_rates` | `zone_id`, `name`, `kind` (`flat`, `price_based`, `weight_based`), `amount`, `min_value`, `max_value`, `delivery_estimate`, `is_active` | "Free above a threshold" is a price-based rate with amount zero. A range holds its minimum and not its maximum, in minor units or grams by `kind`; no maximum is no limit, and a flat rate has neither. Deleted with its zone; at most 50 per zone |
| `tax_rates` | `country_code`, `region_code`, `name`, `rate` | Unique `(store_id, country_code, region_code, name)`. `rate` is a fraction with six decimals (`0.190000` is 19%), from 0 to 1. An empty `region_code` is the whole country. At most 500 per store |
| `discounts` | `code` (citext, null when automatic), `title`, `kind` (`percentage`, `fixed_amount`, `free_shipping`, `buy_x_get_y`), `percentage_bps`, `amount`, `buy_quantity`, `get_quantity`, `get_applies_to`, `max_uses_per_order`, `priority`, `combines_with text[]`, `eligibility` (`everyone`, `segments`, `customers`), `applies_to` (`order`, `products`, `collections`), `min_subtotal_amount`, `min_quantity`, `usage_limit`, `usage_limit_per_customer`, `used_count`, `starts_at`, `ends_at`, `status` (`active`, `disabled`), `version` | Unique `(store_id, code)` where a code exists. `used_count` is the number of the discount's redemptions. An automatic discount has a title and no code; the unique constraint's index finds them, as they are the rows whose code is null |
| `discount_targets` | `discount_id`, `target_type` (`product`, `collection`), `target_id` | `target_id` has no foreign key: what it names is the catalog's, and one that is gone matches nothing |
| `discount_get_targets` | `discount_id`, `target_type`, `target_id` | What the units got are among, for `buy_x_get_y` (P6-WP2); `discount_targets` then says what counts as bought |
| `discount_segments`, `discount_customers` | `discount_id`, `segment_id` or `customer_id` | Whom a discount is for (P6-WP2). A segment a discount names cannot be deleted; a customer's rows go with them |
| `discount_code_batches`, `discount_codes` | `discount_id`, `prefix`; `batch_id`, `discount_id`, `code` (citext) | Unique codes of a discount with `unique_codes` (P8-WP7), each for one order. Unique `(store_id, code)`. Withdrawing a batch deletes the codes nobody used |
| `discount_redemptions` | `discount_id`, `cart_id`, `order_id`, `customer_id`, `email`, `amount`, `code_id` | Basis for usage limits and reporting. Unique `(store_id, discount_id, cart_id)`, and unique `code_id`, so that a code is used once. Written when usage is claimed, with `order_id` null until the order is placed, and deleted when it is released |

## 8. Storefront and content

```mermaid
erDiagram
    THEME_INSTANCE ||--|{ THEME_TEMPLATE : contains
    THEME_INSTANCE ||--o{ THEME_REVISION : snapshots
    THEME_INSTANCE ||--o{ PREVIEW_LINK : "shared by"
    MENU ||--o{ MENU_ITEM : contains
    BLOG ||--o{ ARTICLE : publishes
```

| Table | Key columns | Constraints and notes |
| --- | --- | --- |
| `theme_instances` | `theme_id`, `theme_major`, `name`, `role` (`published`, `draft`), `working_copy_of`, `settings jsonb`, `custom_css` (unused since P5-WP5, where it became a setting; a later release drops it), `version` | At most one `published` instance per store (partial unique index); provisioning gives every store one (P3-WP2). `working_copy_of` links an editor working copy to the instance it edits — at most one per instance (partial unique `(store_id, working_copy_of)`), always a `draft`, deleted with its instance. Publishing copies the working copy over its instance, or swaps the `published` role, in one transaction; every publish locks the store's published row first. Index `(store_id, created_at, id)` for the library |
| `theme_templates` | `theme_instance_id`, `key` (for example `index`, `product`, `product.sale`, `group.header`, `group.footer`), `document jsonb`, `version` | Unique `(store_id, theme_instance_id, key)`. Documents are validated against the theme manifest on write, and their rich text sanitized. A working copy starts with its instance's templates and versions; publishing it gives a changed template of the instance a new version and keeps the version of one that did not change |
| `theme_revisions` | `theme_instance_id`, `kind` (`publish`, `autosave`, `manual`), `label`, `snapshot jsonb`, `created_by` | Snapshot of settings and all templates, deleted with its instance. `autosave` is unpublished work that a restore replaced (P5-WP4); `manual` is a version somebody named (THM-019), at most 100 for a theme, and publishing never removes it |
| `preview_links` | `theme_instance_id`, `token_hash`, `created_by`, `expires_at`, `revoked_at` | Unique `(store_id, token_hash)`; the token itself is never stored. Deleted with its instance. Expired and revoked ones are deleted when the theme gets its next link (P5-WP4) |
| `saved_sections` | `name`, `theme_slug`, `sections jsonb`, `created_by` | Sections kept to be used again (THM-018, P5-WP11): one, or up to 25 in their order, 200,000 characters at most. Unique `(store_id, lower(name))`, at most 100 for a store. They belong to the store and survive the theme; `theme_slug` says which theme's sections they are |
| `menus` | `handle`, `title` | Unique `(store_id, handle)`. `main-menu` and `footer` are created at provisioning |
| `menu_items` | `menu_id`, `parent_id`, `position`, `title`, `link_type`, `link_id`, `url` | Depth limited to three |
| `pages` | `title`, `handle` (citext), `body_html`, `template_suffix`, `seo_title`, `seo_description`, `published_at`, `version` | Unique `(store_id, handle)`. `published_at` alone says whether shoppers see it: null is hidden, a later moment scheduled (P5-WP6) |
| `blogs` / `articles` | Blog: `title`, `handle`, `template_suffix`, SEO fields, `version`. Article: `blog_id`, `title`, `handle`, `author_name`, `excerpt`, `body_html`, `tags text[]`, `image_media_id`, `template_suffix`, `published_at`, SEO fields, `version` | Unique handles per store / per blog. At most 20 blogs per store. An article is deleted with its blog |
| `redirects` | `from_path`, `to_path`, `kind` (`auto`, `manual`) | Unique `(store_id, from_path)`, the path in lower case. A new handle writes one in the transaction that changes it, points earlier ones at the new address and removes one that would lead away from it. At most 100,000 per store |
| `policies` | `type` (`refund`, `privacy`, `terms`, `shipping`), `body_html`, `version` | Unique `(store_id, type)`. Written by the first save, at version 2: a type without a row reads as an empty policy at version 1. Empty text means that shoppers do not see it |
| `form_submissions` | `form`, `email`, `payload jsonb`, `ip_hash` | Contact-form messages, deleted by the nightly cleanup after 30 days. `ip_hash` is an HMAC with a key the database never holds: the address itself is not stored |

## 9. Operations

| Table | Key columns | Constraints and notes |
| --- | --- | --- |
| `audit_logs` | `actor_type`, `actor_id`, `action`, `resource_type`, `resource_id`, `summary jsonb`, `ip`, `user_agent`, `request_id`, `occurred_at` | Store-level audit trail. Primary key `(store_id, id, occurred_at)` (§1.3). Append-only: `sb_runtime` may only insert and read. Partitioned monthly |
| `notification_templates` | `type`, `locale`, `subject`, `title`, `body`, `version` | What a merchant wrote instead of the platform's words (P6-WP6); restoring the default deletes the row. Unique `(store_id, type, locale)` |
| `sender_domains` | `address`, `domain`, `selector`, `public_key`, `private_key_encrypted`, `private_key_id`, `status` (`pending`, `verified`, `failed`), `problem`, `has_dmarc`, `failing_since`, `verified_at`, `requested_at`, `last_checked_at` | The merchant's own address of emails (NTF-003, P7-WP8), one per store. The private key is sealed as payment credentials are; a store's export leaves it out |
| `email_messages` | `type`, `is_test`, `to_email`, `subject`, `status` (`queued`, `sending`, `sent`, `failed`, `bounced`, `complained`), `attempts`, `leased_until`, `provider`, `provider_message_id`, `error`, `related_type` (`order`, `sign_in_code`, `form_submission`, `cart`), `related_id`, `detail_id`, `locale`, `dedupe_key`, `sent_at` | One row per recipient. Unique `(store_id, dedupe_key)` prevents duplicate sends. `detail_id` is the shipment or refund. The subject never holds a sign-in code. Deleted after 90 days |
| `notification_preferences` | `user_id`, `new_order`, `low_stock` | What a member of staff chose; without a row owners are told and others are not. Unique `(store_id, user_id)` |
| `bulk_jobs` | `kind` (`product_import`, `product_export`, `inventory_import`, `inventory_export`, `customer_import`, `customer_export`, `order_export`, `audit_export`, `store_export`, `product_edit`), `status` (`awaiting_file`, `queued`, `running`, `succeeded`, `failed`, `cancelled`), `dry_run`, `params jsonb` (the file's name and size, an export's filters or location), `input_key`, `result_key`, `error_report_key`, `progress_current`, `progress_total`, `summary jsonb` (`created`, `updated`, `unchanged`, `failed`), `issues jsonb`, `failure_reason`, `cancel_requested_at`, `created_by`, `created_at`, `updated_at`, `started_at`, `finished_at` | Imports and exports (P2-WP7). `dry_run` only on imports; `progress_current` ≥ 0 and at most `progress_total`. `issues` keeps the rows that failed, at most 10,000, for the error report. Indexes `(store_id, created_at, id)` for the list, newest first, and `(store_id, status)` for the claims of the per-store cap. Deleted with their files 7 days after creation. `position`: the last product an edit wrote, in the same transaction as the product, so that no price is changed twice |
| `analytics_events` | `type` (`page_view`, `product_view`, `add_to_cart`, `checkout_started`, `purchase`), `session_id`, `visitor_id`, `path`, `source`, `medium`, `campaign`, `utm jsonb` (the term and the content), `product_id`, `cart_id`, `order_id`, `device`, `occurred_at` | What visitors did (P6-WP4). Pseudonymous: `visitor_id` is an HMAC under a salt that changes daily (security §10), null for an order. No address, no country, no customer. Append-only for `sb_runtime`; partitioned monthly |
| `daily_metrics` | `date`, `metric`, `dimension`, `value`, `updated_at` | What a day's events add up to, in the store's time zone, counted again each hour for the last three days. `dimension` is a source, or empty for the whole store. Unique `(store_id, metric, date, dimension)`. Sales are not here: they are read from the orders |
| `consent_records` | `consent_id`, `analytics`, `marketing`, `region` (`opt_in`, `opt_out`), `version`, `created_at` | What visitors chose about being measured (SFR-011; P6-WP5), under a random identifier that only their browser has besides. Deleted after two years |
| `product_feeds` | `channel` (`google`, `meta`), `is_enabled`, `file_key`, `generated_at`, `items_count`, `skipped_count`, `failed_at` | The product feeds of a store (MKT-002; P6-WP5); the file is in object storage under `stores/{store_id}/feeds/`. Unique `(store_id, channel)` |
| `metafield_definitions` | `owner_type` (`product`, `variant`, `collection`, `customer`, `order`), `key`, `type` (`text`, `multiline_text`, `rich_text`, `number`, `boolean`, `date`, `color`, `url`, `image`), `name`, `description`, `rules jsonb`, `is_visible`, `version` | A field a merchant added (CAT-010, P6-WP8). Unique `(store_id, owner_type, key)`. `rules` holds the least and most, or the choices. `CHECK`: a field of customers or orders is never visible to shoppers |
| `metafield_values` | `definition_id`, `owner_type`, `owner_id`, `value jsonb` | One value of one record: a string, a number or a boolean. Unique `(store_id, definition_id, owner_id)`; goes with its definition. `owner_id` has no foreign key, since an owner is a record of one of five tables |
| `reviews` | `product_id`, `order_id`, `status` (`pending`, `published`, `rejected`), `rating`, `title`, `body`, `author_name`, `suspicions text[]` | What a buyer wrote (CAT-011, P6-WP8). Unique `(store_id, order_id, product_id)`; `rating` from 1 to 5 |
| `api_tokens` | `name`, `permissions text[]`, `token_hash`, `hint`, `previous_token_hash`, `previous_expires_at`, `created_by`, `last_used_at`, `expires_at`, `revoked_at` | A store's API tokens (P8-WP1; ADR-026). Only the SHA-256 of a secret is kept, and the last four characters. Unique `(store_id, token_hash)`. `created_by` has no foreign key: it is a person of the control plane, and the token outlives their membership |
| `api_token_usage` | `api_token_id`, `day`, `operation_id`, `requests`, `refused`, `rate_limited`, `failed` | Requests of a token by day and operation, added to every 30 seconds. Kept 90 days |
| `webhooks` | `name`, `url`, `topics text[]`, `secret_encrypted`, `secret_key_id`, `previous_secret_encrypted`, `previous_secret_key_id`, `previous_secret_expires_at`, `enabled`, `disabled_reason` (`switched_off`, `failing`), `failing_since`, `last_delivered_at`, `sending_until`, `app_installation_id`, `created_by` | Which programs hear of what (API-005; P8-WP2). The secret is sealed for its row (security §8), since it signs. `sending_until` is the lease of the run that sends. With `app_installation_id` the row is an app's: it has no address or secret of its own, since the app's registration holds them. `created_by` has no foreign key: it is a person of the control plane |
| `webhook_deliveries` | `webhook_id`, `event_id`, `topic`, `payload`, `status` (`queued`, `delivered`, `failed`, `cancelled`), `attempts`, `response_status`, `failure`, `duration_ms`, `replay_of`, `last_attempt_at`, `next_attempt_at` | The delivery log and the queue in one; `next_attempt_at` is set exactly while a delivery is queued. `payload` is text, sent to the byte. Goes with its webhook; kept 30 days |
| `app_installations` | `app_id`, `permissions text[]`, `extensions` (those the store agreed to), `active_extensions text[]` (the handles that are on), `installed_by`, `installed_at`, `last_used_at`, `uninstalled_at` | The apps of a store and what each was given (API-006; P8-WP3, ADR-027). At most one in use per app. `app_id` has no foreign key: apps are of the control plane |
| `app_codes` | `app_id`, `code_hash`, `redirect_url`, `code_challenge`, `permissions text[]`, `extensions`, `granted_by`, `expires_at`, `used_at` | Authorization codes: a minute, once. Only the hash is kept; a second use ends the tokens |
| `app_tokens` | `app_installation_id`, `kind` (`access`, `refresh`), `token_hash`, `expires_at`, `replaced_at` | Tokens of an installation, hashes only. A replaced refresh token still answers for two minutes; used later, it ends them all |
| `product_ratings` | `product_id`, `reviews_count`, `rating_sum` | What a product's published reviews add up to, kept in the transaction that changes one |
| `review_requests` | `order_id`, `requested_at` | An order whose shopper was asked, so that nobody is asked twice |

Tables added in later phases are specified when their work package starts: apps and installations (P8); price lists, translations and additional locations (P9).

## 10. Integrity rules

Where each invariant is enforced. "Database" means a constraint that holds even if application code is wrong.

| Invariant | Enforced by |
| --- | --- |
| A row belongs to exactly one store and is invisible to others | Database: `store_id not null`, forced row-level security |
| A child row cannot reference another store's parent | Database: composite foreign keys |
| One order per completed cart | Database: unique `(store_id, cart_id)` on `orders` |
| Order numbers are unique and increasing per store | Database: unique `(store_id, number)`; counter row lock in the order transaction |
| One published theme instance per store | Database: partial unique index |
| One primary domain per store; a hostname belongs to one store | Database: unique and partial unique indexes |
| Stock of a "stop selling" variant never goes negative | Database: conditional atomic `UPDATE` (see [Commerce flows §6](06-commerce-flows.md#6-inventory)); `CHECK` constraints |
| The inventory ledger equals the level | Application: level and movement written in one transaction; verified by property tests and a consistency job |
| Refunds never exceed the captured amount; fulfilled quantity never exceeds ordered | Application inside a transaction with a row lock on the order; property tests |
| Order totals equal the totals engine's output | Application: totals are computed only by the pricing package; verified by tests |
| A discount's usage limit is never exceeded | Database: conditional atomic `UPDATE` on `used_count` |
| Events exist if and only if their state change committed | Database: same transaction as the change (outbox) |
| Templates conform to the theme schema | Application: validated on every write and before publish |
| Money is integer minor units | Database: `bigint` columns; lint rule against floats in money paths |

## 11. Schema change rules

Migrations are forward-only, reviewed SQL, and compatible with the previously deployed application version (expand, migrate, contract). The full workflow and the checklist for adding a table are in [Engineering standards §6](../engineering/01-engineering-standards.md#6-database-workflow).
