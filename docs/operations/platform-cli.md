# Runbook: platform operations CLI

> **Status:** P1-WP9 · **Date:** 2026-12-08 · Covers the runbook "store suspension and reinstatement" of [infrastructure §12](../architecture/08-infrastructure-and-operations.md#12-runbooks), beside the platform console (PLT-001…003, P7-WP4).

`pnpm platform` is how platform staff find organizations and stores, look at one store, change a store's status and manage platform staff. Every command, a look-up included, is recorded in `platform.audit_logs` with the operator's name. Its code is in `apps/api/scripts/platform.ts` and `apps/api/src/system/`.

## The platform console

`https://console.<PLATFORM_DOMAIN>` (`CONSOLE_URL`; `http://localhost:5174` in development) does what these commands do, and more, for people with a staff role and an authenticator app.

1. The person creates an ordinary account in the admin and sets up an authenticator app under **Account security**.
2. Somebody with access to the server grants the role: `pnpm platform staff grant <email> <role>`. This stays a command on purpose: nobody can become staff from a browser.
3. They sign in to the console with the same account, and their code each time.

| Task | Console | Command |
| --- | --- | --- |
| Find and look at stores, organizations | Stores, Organizations, Users | `organizations find`, `stores find`, `stores show` |
| Suspend, reinstate, close a store | The store's page | `stores set-status` |
| Extend a trial, override a limit, give credit | The store's and the organization's page | none |
| Visit a store's admin | The store's page | none |
| Work on abuse reports | Abuse reports | none |
| Plans, flags | Plans, Feature flags | `plans …`, `pnpm flags …` |
| Retire a theme, withdraw a version | Themes | none |
| Take a lost second factor off an account | The user's page | `accounts reset-mfa` |
| Rotate the keys of stored secrets | none | `secrets rotate` |
| Grant and revoke staff | The list only | `staff grant`, `staff revoke` |
| Payments without an order, reindexing, collections | none | `payments …`, `search reindex`, `collections rebuild` |

## Before you start

- **Who may run it.** The CLI has no sign-in. Its authority is the database credentials it runs with, so whoever runs it acts with every staff role. In staging and production it is run only under the just-in-time, approved and logged database access of [security §13](../architecture/07-security-and-compliance.md#13-platform-staff-access). The role a task needs is stated below; run only what your role allows. For everyday work use the [platform console](#the-platform-console), which enforces the roles.
- **Who you are.** The audit log names the operating-system user that runs the command (`summary.operator`, actor `system`). Use your own account, never a shared one.
- **Settings.** The CLI reads `apps/api/.env` like the API, or the environment.

| Setting | Used for |
| --- | --- |
| `DATABASE_URL` (`sb_runtime`) | Finding, showing and changing stores; row-level security applies |
| `SYSTEM_DATABASE_URL` (`sb_system`) | The `staff` commands only: nothing else may write `platform.platform_staff` |
| `VALKEY_URL` | Telling running processes that a staff member changed |
| `STORES_DOMAIN` | The stores' platform hostnames |

In development and test the local services are the defaults (`pnpm infra:up`). Exit codes: `0` done, `1` refused (nothing found, a transition the lifecycle forbids, an unknown account), `2` the command was not understood (it prints its usage).

## Commands

| Command | Does |
| --- | --- |
| `pnpm platform organizations find <text>` | Organizations by TypeID (`org_…`), by name (contains, case ignored) or by a member's exact email address; at most 20 |
| `pnpm platform stores find <text>` | Stores by TypeID (`store_…`), handle or name (contains), exact hostname, or their organization's TypeID; at most 20 |
| `pnpm platform stores show <store>` | One store, named by TypeID, handle or hostname: status and since when, organization and owner, plan and trial, locale and currency, dates, domains, member counts |
| `pnpm platform stores set-status <store> <status> --reason <text>` | Moves the store along its lifecycle; the reason is required and kept in the audit log |
| `pnpm platform payments stuck` | Payments taken without an order for more than five minutes, and refunds without an answer for more than an hour, in every store. Needs `SYSTEM_DATABASE_URL`. What to do about them: [payment anomalies](payment-anomalies.md) |
| `pnpm platform payments mark-returned <store> <payment> --reason <text>` | Records that the money of a payment without an order went back outside the platform. The provider is not asked. No order can be made of the payment afterwards, and its cart opens again. Refused for a payment that has an order or went back already. Audited as `payment.marked_returned` |
| `pnpm platform collections rebuild <store>` | Marks every automated collection of the store stale and announces it (`collection.updated`); the worker matches each again within moments, and `membershipPending` shows on a collection until it has. For memberships that drifted, for example after a restore |
| `pnpm platform search reindex <store>` | Rewrites the store's products in the search index from the database, page by page, then removes documents whose products are gone; results stay available throughout. For a store whose search results are wrong |
| `pnpm platform search reindex --all` | Builds a new search index of every store beside the live one, then swaps them at once and drops the old one; changes made meanwhile reach both. For new index settings, or an index that was lost. One at a time: a second is refused by the worker while the first runs |
| `pnpm platform themes install-default <store>` | Records the themes this build ships in the catalog, then installs the default theme (`base`, its newest major) as the store's published theme with its default templates, unless the store has a published theme already. For a store created before themes existed (P3-WP2): new stores get it while they are provisioned |
| `pnpm platform themes install-default --all` | The same for every store, each in its own transaction, a page of stores at a time; stores with a published theme are left as they are. Safe to run again |
| `pnpm platform plans list` | Every version of every plan with its price in minor units and who sees it: `public` plans are offered to merchants, `hidden` ones are given by staff, `legacy` ones are only kept by the stores that have them |
| `pnpm platform plans show <code>` | The newest version of a plan as JSON, the form `publish` takes |
| `pnpm platform plans publish <file>` | Publishes a new plan, or a new version of one, from a JSON file. To change a price: `show` into a file, edit it, `publish`. The versions before it become `legacy`; stores keep the version they have, new trials start on the newest |
| `pnpm platform plans set-visibility <code> <version> <visibility>` | Offers, hides or retires a version. The plan trials start on cannot retire without another version |
| `pnpm platform accounts reset-mfa <email> --reason <text>` | Takes the authenticator app and the recovery codes off an account and ends its sessions; its owner is told by email and can then sign in with the password. For somebody who lost both. **First make sure who they are**, by a way that does not go through the account's email alone: whoever controls that mailbox could reset the password and would now need nothing else. Audited as `user.mfa_reset` with the reason and the operator |
| `pnpm platform secrets rotate` | Seals every stored secret (payment credentials, authenticator secrets, keys of sender addresses) again with the first of `CREDENTIAL_KEYS`, and says how many secrets each key still seals. The middle step of changing that setting: [leaked secret](staging.md#leaked-secret). Safe to run again. A secret that no configured key opens is left and counted, and the command ends with `1` |
| `pnpm platform staff list` | Platform staff, revoked members included |
| `pnpm platform staff grant <email> <role>` | Makes an existing account staff with `support`, `finance`, `trust_safety` or `admin`; changes the role of existing staff; restores access after a revocation |
| `pnpm platform staff revoke <email>` | Ends staff access; the row stays, inactive, so the audit trail keeps pointing at it |

Audit actions: `organization.searched` and `store.searched` (query, number of results), `store.viewed`, `store.status_changed` (from, to, reason), `plan.published` and `plan.visibility_changed` (code, version, visibility, the operator), `platform_staff.granted`, `platform_staff.role_changed` (with the previous role), `platform_staff.revoked`, `secrets.rotated` (the key, how many secrets by table, the operator), `collections.rebuild_requested` (the number of collections, the operator) `search.reindex_requested` (`scope` `store` or `all`, the reindex's `run`, the operator), `themes.install_default_requested` (`scope` `store` or `all`, the operator) and `themes.default_installed` (one per store that got the theme, in the transaction that installed it, with the operator). The status change is the tenancy module's own use case: its event `store.status_changed`, its row and the audit entry commit in one transaction.

## Store suspension and reinstatement

**Role:** Trust & safety (security §14). In the console: **Abuse reports**, or **Suspend** on the store's page. The commands below are for when it is not available.

**Symptoms.** An abuse report, a fraud or chargeback signal, a legal request, or a store breaching the acceptable-use policy.

**Checks.**

1. Find the store: `pnpm platform stores find <handle, name or hostname>`.
2. Look at it: `pnpm platform stores show <store>`. Check the organization and owner, the current status and since when, and that the hostname in the report is one of the store's domains.
3. Record the case in the review queue with its reference; the reason you give below points at it.

**Actions.**

- Suspend: `pnpm platform stores set-status <store> suspended --reason "<case reference and cause>"`. The output shows the transition, for example `Demo Lamps  store_…: trial → suspended.`
- Reinstate after review or a successful appeal: `pnpm platform stores set-status <store> active --reason "<case reference and outcome>"`.
- Close for good: `pnpm platform stores set-status <store> closed --reason "…"`. A closed store can be reopened within 30 days.

The lifecycle (system architecture §7.7) decides what is allowed: `suspended` goes only to `active` or `closed`. A store suspended here stays so whatever its owner pays, closes or reopens; one that is suspended because nobody paid can be suspended here as well, which makes it yours to lift. A refused change prints, for example, `A suspended store cannot become past_due.`, exits with 1 and changes nothing.

**What it does.** The storefront answers with an unavailable page within 30 seconds. In the admin everything can be read and exported and the plan can be paid; nothing else can be changed. Reminders and other emails to shoppers stop.

**Escalation.** A store suspended in error, or one whose suspension is contested by its owner, goes to the Trust & safety lead. Suspected cross-tenant exposure follows its own runbook instead.

## Search results that are wrong or missing

**Role:** Platform engineering.

**Symptoms.** A merchant reports that a product is missing from search, or shows an old title, price or stock state, for more than a minute; or the metric `sb.search.consistency.checks` reports `drift` (infrastructure §8).

**Checks.**

1. Find the store: `pnpm platform stores find <handle, name or hostname>`.
2. `pnpm events status` and `pnpm events dead-letters`: failed `search-index` jobs (an unreachable engine, a rejected key) show there with their reason. Retry them once the cause is fixed: `pnpm events retry --all`.
3. The worker's log: `search.sync_not_queued` means a sync could not be asked for; the hourly check asks again, so a store catches up within the hour by itself.

**Actions.**

- One store: `pnpm platform search reindex <store>`. Results stay available throughout.
- Every store, for new index settings or a lost index: `pnpm platform search reindex --all`. The live index keeps answering until the swap. The worker refuses a second while one runs; one that stopped expires an hour after its last page.
- Once after the release of P3-WP7: `pnpm platform search reindex --all`. Documents written before it have no `option_pairs`, so collections and search cannot filter or count by option values until they are rewritten; products changed since are already right.

**Escalation.** Drift that comes back after a reindex points at an event the indexer does not follow: platform engineering.

## Managing platform staff

**Role:** Admin.

1. The person signs up in the admin with their own address and verifies it; staff accounts are ordinary accounts.
2. `pnpm platform staff grant <email> <role>`, with the least role their work needs (security §13).
3. To change the role, grant the new one. To end access, `pnpm platform staff revoke <email>`.

Every running API and worker drops its cached answer for that user at once (the `platform.staff` topic on Valkey), so staff-only feature flags follow without a restart. If Valkey is unreachable the command says so, and processes follow within 60 seconds.

Feature flags have their own command, `pnpm flags` (PLT-005).

## Demo data

`pnpm db:seed` (after `pnpm db:migrate`) creates the demo organization **Demo Company**, for local development and end-to-end tests only; it is never run against staging or production.

| Store | Hostname | Country, currency |
| --- | --- | --- |
| Demo Lamps (`demo-lamps`) | `demo-lamps.stores.localhost` | US, USD |
| Demo Tees (`demo-tees`) | `demo-tees.stores.localhost` | DE, EUR |
| Demo Large Store (`demo-large`) | `demo-large.stores.localhost` | US, USD; 10,000 products and 22,500 variants (step `large-catalog`), for query plans and performance checks (testing strategy §7) |

Every user signs in with the password `storebuilder-demo`. The owner owns every store; the others are staff of Demo Lamps.

| Address | Role |
| --- | --- |
| `owner@demo.example` | Owner (organization owner) |
| `admin@demo.example` | Admin |
| `catalog@demo.example` | Catalog manager |
| `fulfillment@demo.example` | Order fulfiller |
| `marketing@demo.example` | Marketer |
| `design@demo.example` | Designer |
| `analyst@demo.example` | Analyst (read-only) |

The stores are provisioned as the API provisions them: a verified platform domain, the latest pro plan (paid for until 2099, so that the demo is never stopped), which has room for a member of every role, their settings and counters. Each has a shipping zone with three rates and example tax rates (USD stores in California and New York, on top of the price; the EUR store in Germany and Austria, included in it), unless it has some already. They were created at the seed's fixed instant (2026-01-01). The seed is idempotent: a second run changes nothing. The hostnames follow `STORES_DOMAIN` in the repository's `.env` (default `stores.localhost`); set it to the API's value if you changed that. No platform staff are seeded: grant a role to a demo user with `pnpm platform staff grant` if you need one.
