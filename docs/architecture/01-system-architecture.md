# System Architecture

> **Status:** Baseline v1.0 · **Date:** 2026-11-15 · **Related:** [Tech stack](02-tech-stack.md) · [Data model](03-data-model.md) · [API design](04-api-design.md) · [Decision records](../adr/0001-foundational-decisions.md)

## 1. Purpose

This document describes the structure of the system: its deployable parts, the modules inside the backend, how tenants are isolated, how data flows, and how the design is expected to evolve. Detailed designs for specific areas live in their own documents: the [data model](03-data-model.md), the [API](04-api-design.md), the [storefront and theme engine](05-storefront-and-theme-engine.md), [commerce flows](06-commerce-flows.md), [security](07-security-and-compliance.md) and [infrastructure](08-infrastructure-and-operations.md).

## 2. Architectural drivers

The requirements that shape the architecture most, and what each one forces.

| Driver | Source | Consequence |
| --- | --- | --- |
| Thousands of small tenants on shared infrastructure | NFR-SCAL-01, TEN-004 | Shared database and schema with a tenant key on every row, enforced by row-level security; no per-tenant infrastructure |
| A tenant must never see or slow another | NFR-SEC-02, NFR-SCAL-04 | Two isolation layers; per-store rate limits and job concurrency caps; cache keys always include the store |
| Storefronts must be fast everywhere | NFR-PERF-01, NFR-PERF-02 | Server rendering, visitor-agnostic HTML cached at the edge, event-driven invalidation, enforced theme budgets |
| Orders and money must be exact | NFR-DATA-01, NFR-DATA-02 | Integer money, one authoritative totals engine, idempotent operations, transactional outbox |
| Merchants customize without code, safely | THM-002, THM-014 | Schema-driven themes: JSON templates validated against typed section schemas |
| Markets differ in payments, shipping, tax, language | D1, D2 in the vision | Every external capability sits behind a port with replaceable adapters; locale is data |
| Everything the UI does, an API does | API-001, API-002 | First-party apps are ordinary clients of the public API surfaces |
| A small team must move fast for years | NFR-MAIN-01 | One language, one repository, a modular monolith with enforced boundaries |

## 3. Principles

1. **Modular monolith first.** One backend codebase, deployed as an HTTP process and a worker process. Modules have hard boundaries so that any module can become a service later without a rewrite.
2. **The database is the source of truth; everything else is derived.** Search indexes, caches and analytics can always be rebuilt from PostgreSQL.
3. **State changes and their events commit together.** Events are written to an outbox in the same transaction as the change.
4. **Ports and adapters at every external boundary.** The core never imports a provider SDK.
5. **Stateless services.** Any instance can serve any request; state lives in PostgreSQL, Valkey and object storage.
6. **Fail closed on isolation, fail soft on features.** A missing tenant context is an error; a failing search engine degrades one feature.
7. **Contracts are code.** Request, response and event shapes are Zod schemas shared by server and clients.

## 4. System context

```mermaid
flowchart LR
    M["Merchant and staff"] -->|manage the store| ADM["Admin and visual editor"]
    S["Shopper"] -->|browse and buy| SF["Storefronts on store domains"]
    D["Developer or partner"] -->|integrate| API["Public APIs"]
    O["Platform staff"] -->|operate| PC["Platform console"]

    subgraph SB["StoreBuilder platform"]
        ADM
        SF
        API
        PC
    end

    SB --> PSP["Payment providers"]
    SB --> EML["Email and messaging providers"]
    SB --> EDGE["DNS, CDN and TLS edge"]
    SB --> BILL["Subscription billing provider"]
    SB --> EXT["Tax, shipping and other services"]
```

## 5. Containers

```mermaid
flowchart TB
    SH["Shopper browser"] --> EDGE
    MB["Merchant browser"] --> EDGE
    EDGE["Edge: DNS, CDN, WAF, custom hostnames and TLS"]

    EDGE --> STOREFRONT["storefront: Next.js server rendering"]
    EDGE --> ADMIN["admin: static single-page app"]
    EDGE --> APIP["api: NestJS HTTP process"]
    EDGE --> IMG["imgproxy: image transforms"]

    STOREFRONT -->|Storefront API| APIP
    ADMIN -->|Admin API| APIP

    APIP --> PG[("PostgreSQL")]
    APIP --> VK[("Valkey: cache, rate limits, queues")]
    APIP --> OBJ[("Object storage")]
    APIP --> SE[("Meilisearch")]

    WORKER["worker: same codebase, job processors"] --> PG
    WORKER --> VK
    WORKER --> SE
    WORKER --> OBJ
    STOREFRONT --> VK
    IMG --> OBJ

    APIP --> PROV["External providers"]
    WORKER --> PROV
```

| Container | Technology | Responsibility | Scales by |
| --- | --- | --- | --- |
| **api** | NestJS on Fastify | All HTTP APIs (auth, admin, storefront, platform), inbound provider webhooks | Replicas behind a load balancer |
| **worker** | Same codebase, BullMQ processors | Outbox relay, event subscribers, email, indexing, imports, scheduled jobs | Replicas; per-queue concurrency |
| **storefront** | Next.js | Renders every store's storefront, checkout and account pages by host | Replicas; CDN in front |
| **admin** | Vite + React, static files | Merchant dashboard and visual editor | CDN |
| **platform-admin** | Vite + React, static files, separate origin | Internal console (P7-WP4) | CDN, access-restricted |
| **web** | Next.js, one process, no session and no cookie | The platform's own site (P7-WP9): offer, prices, themes, help center, legal documents, in English and Persian | CDN |
| **PostgreSQL** | Managed PostgreSQL 18 | System of record | Vertical, read replicas, partitioning, then cells |
| **Valkey** | Managed Redis-protocol store | Queues, cache, rate limits, shared storefront cache | Vertical, then separate instances per use |
| **Meilisearch** | Search engine | Storefront search and faceted filtering | Vertical, then per-cell instances |
| **Object storage** | S3-compatible | Media originals, imports and exports | Managed |
| **imgproxy** | Image transformer | On-the-fly resize and format conversion, signed URLs | Replicas behind the CDN |
| **Edge** | CDN, WAF, DNS, custom hostnames | TLS for every store domain, caching, protection | Managed |

## 6. Backend: modular monolith

### 6.1 Module map

Each module owns its tables, exposes a public interface, and publishes events. **Control-plane** modules hold platform-wide data; **data-plane** modules hold per-store data.

| Module | Plane | Responsibility | Publishes |
| --- | --- | --- | --- |
| `identity` | Control | Users, credentials, sessions, MFA, external sign-in, sign-in history; shopper sign-in primitives | `user.registered` |
| `tenancy` | Control | Organizations, memberships, roles, invitations, store registry, lifecycle, provisioning, launch readiness | `store.created`, `store.status_changed` |
| `domains` | Control | Hostnames, verification, TLS state, host-to-store map | `domain.verified`, `domain.removed` |
| `billing` | Control | Plans, entitlements, subscriptions, dunning | `subscription.changed` |
| `platform` | Control | Feature flags, platform staff, impersonation, console operations | — |
| `audit` | Both | Reading the append-only audit log, which `runtime/audit` writes | — |
| `themes` | Both | Theme catalog and versions (control); theme instances, templates, revisions (data) | `theme.published` |
| `media` | Data | Uploads, media records, image URLs | — |
| `catalog` | Data | Products, options, variants, collections | `product.*`, `collection.*` |
| `inventory` | Data | Locations, levels, movements, reservations, telling staff what runs out | `inventory.level_changed`, `inventory.stock_low` |
| `customers` | Data | Customers, addresses, shopper sessions, consent, segments | `customer.*` |
| `discounts` | Data | Discount definitions, eligibility, redemptions | — |
| `shipping` | Data | Zones, rates, rate resolution, places of pickup and areas of local delivery | — |
| `tax` | Data | Tax settings, rates, tax calculation port | — |
| `payments` | Data | Provider configurations, payment sessions, transactions, provider webhooks | `payment.*` |
| `cart` | Data | Carts, lines, totals (using the pricing library) | `checkout.started`, `checkout.abandoned` |
| `checkout` | Data | Orchestrates cart completion into an order; draft orders | — |
| `orders` | Data | Orders, lines, timeline, fulfillments, refunds, held payments, invoices | `order.*`, `fulfillment.*` |
| `metafields` | Data | The fields a merchant adds to products, variants, collections, customers and orders, and their values | `metafields.changed`, `metafield_definition.changed` |
| `reviews` | Data | Product reviews by buyers, moderation, ratings | `review.*` |
| `content` | Data | Pages, blogs, menus, redirects, policies, forms | `page.*`, `menu.*`, `policy.updated` |
| `notifications` | Data | Templates, rendering, sending, delivery log | — |
| `search` | Data | Index documents, query interface | — |
| `analytics` | Data | Event ingestion, rollups, reports, records of cookie consent | — |
| `storefront` | Both | The Storefront API's reading routes: publishable keys (control), which credential reaches which store, and the answers put together from the modules below ([ADR-020](../adr/0020-storefront-api-module.md)); the invalidation worker of the storefront's caches (P3-WP9) | — |
| `bulk` | Data | Background import and export jobs; reaches products, media and stock only through the catalog, media and inventory modules' public interfaces, and the audit log through the audit module's | `bulk_job.finished` (planned) |
| `apps` | Both | Programs that stores let in: API tokens, their admission and usage (P8-WP1); apps of organizations (control), their consent, installations, OAuth tokens and pages in the admin (P8-WP3) | `app.*` |
| `webhooks` | Data | Outbound webhooks of a store: subscriptions, signed deliveries, their log and replay (P8-WP2); the events of installed apps (P8-WP3) | — |

A module publishes an event only when something consumes it. The "Publishes" column is kept identical to the event catalog in [API design §11.2](04-api-design.md#112-event-catalog-v1).

Shared code that is not a module: `packages/core` (money, identifiers, results, errors) and `packages/contracts` (API and event schemas).

### 6.2 Inside a module

```text
modules/catalog/
  domain/          entities, value objects, domain services, domain events — no framework, no I/O
  application/     use cases (commands and queries), ports the module needs
  infrastructure/  repositories (Drizzle), adapters for ports
  interface/       HTTP controllers bound to contracts, job processors, event subscribers
  index.ts         the module's public interface — the only file other modules may import
```

### 6.3 Rules between modules

1. **Tables are private.** A module never reads or writes another module's tables.
2. **Synchronous calls use the public interface** exported from `index.ts`, and take the caller's unit of work so they join the same transaction when needed.
3. **Reactions use domain events.** If module B must do something *after* A changes state, B subscribes to A's event.
4. **Dependencies point one way.** Allowed directions, from top (depends on) to bottom:

   ```text
   notifications · search · analytics · webhooks · bulk · storefront    react to events, read through public interfaces
   metafields · reviews                                add to records of the modules below
   checkout → orders                                   orchestration
   cart                                                uses catalog, inventory, discounts, shipping, tax, customers
   catalog · inventory · customers · discounts · shipping · tax · payments · content · themes · media
   identity · tenancy · domains · billing · platform · audit · apps
   core · contracts                                    shared kernel
   ```

5. **Boundaries are enforced by tooling** (dependency-cruiser in CI), not by convention. The directions above are encoded as tiers in `apps/api/module-tiers.json`, lowest first, with `orders` below `checkout`; `pnpm lint` fails on an import into another module's internals or into a higher tier, and `pnpm gen:module` creates only modules placed there. `apps` (P8) is placed when it is designed.

## 7. Multi-tenancy

### 7.1 Model

- The **store** is the tenant. Every data-plane table has a non-null `store_id`.
- All stores share one PostgreSQL database and schema ([ADR-002](../adr/0001-foundational-decisions.md)).
- The application connects with a role that **cannot bypass row-level security**. Every data-plane table has a forced policy that only exposes rows whose `store_id` equals the transaction's tenant setting.
- Cross-store work (scheduled jobs, the platform's figures, `pnpm platform`) uses a separate system role through a separate, explicitly injected data source that application modules cannot import.

### 7.2 How the tenant is determined

| Surface | Store identified by | Verified by |
| --- | --- | --- |
| Admin API | `{storeId}` in the URL path | Session user is a member of that store, as an owner or admin of its organization or through `store_members`; permission check per route |
| First-party storefront | `Host` header → `domains` table | Hostname is verified and maps to a provisioned store; the storefront server calls the API with a signed service token carrying the host, or the store it resolved before |
| Storefront API for headless clients | Publishable key | Key belongs to the store; optional origin allow-list |
| Inbound provider webhooks | Provider configuration ID in the path, or provider account ID in the payload | Signature checked with that configuration's secret |
| Background jobs | `storeId` in the job envelope | Written by a producer already inside a tenant context; validated by schema |
| Platform console | Explicit store ID | Staff role per route; `sb_runtime` inside that store's tenant context, the system role never; every access audited |

### 7.3 Context propagation

1. An interceptor resolves the tenant and builds a `StoreContext` (store, actor, permissions). For a route under `/admin/v1/stores/{storeId}` it does so before the request's input is validated: no session answers `401`, and a store that does not exist or that the user is not a member of answers `404`, the two indistinguishable. A user is a member as an owner or admin of the store's organization, or through `store_members`; an organization `member` enters only the stores they are a member of. The context carries the user's effective permissions, the union of their organization's and their store role's (API design §5), and a member without the route's permission gets `403`, also before validation. Every such route declares `401`, `403` and `404` in its contract, which `defineRoute` checks. Entitlements are not part of the context: code reads them where it needs them, through `EntitlementsService`, whose per-store cache serves requests and jobs alike (§14).
2. The request runs inside one database transaction opened by `withStore(storeId, …)` through the unit of work. Its first statement is `select set_config('app.store_id', $1, true)`, a transaction-local setting. Control-plane work of the request joins the same transaction, so a request holds one connection.
3. Repositories of tenant tables extend `TenantRepository`, which can be built only from the open unit of work (`UnitOfWork.scope`) and filters by its store. There is no way to obtain a data-plane repository without a `StoreContext`.
4. Events written to the outbox and jobs enqueued during the request carry the same `storeId`. A tenant job's envelope takes the store from the unit of work that enqueues it, and `TenantJobProcessor` runs the job in a unit of work of that store.
5. Logs, traces and metrics are tagged with the store ID.

### 7.4 Isolation layers

| Layer | Mechanism | Catches |
| --- | --- | --- |
| 1. Routing | Membership and permission check before any handler runs | A user addressing a store they do not belong to |
| 2. Application | Repositories are constructed from the tenant transaction and always filter by store | Ordinary programming mistakes |
| 3. Database | Forced row-level security on every data-plane table; composite foreign keys that include `store_id` | A forgotten filter, a crafted identifier from another store |
| 4. Caches and search | Store ID is part of every cache key and a mandatory server-side search filter | Cross-store cache or search results |
| 5. Verification | An automated suite attempts cross-store access on every tenant endpoint, on every build | Regressions in any of the above |

### 7.5 Fairness between tenants

- Rate limits per store and per client on every API surface.
- Per-store concurrency caps on background work (imports, exports, bulk edits, webhook deliveries).
- Query timeouts and result limits; no unbounded list endpoints.
- **Database connections:** a store holds at most half of a process's pool (`StoreShares` in the unit of work). What it asks beyond that waits up to five seconds for its own turn, and is then answered 429. A rate limit alone does not do this: requests within the limit filled the pool and made every other store wait (measured in [load baselines](../operations/load-baseline.md#noisy-neighbor)).
- Per-store metrics (requests, queue time, database time) so a noisy store is visible.

### 7.6 Cell-ready rules

The v1 deployment is one cell. These rules keep the option of many cells open at no cost today:

1. Data-plane rows reference the control plane only through `store_id`; control-plane rows never reference data-plane rows.
2. Identifiers are globally unique (UUIDv7) and never encode a location.
3. No request path queries across stores.
4. Events and jobs carry `store_id`; consumers never assume co-location of two stores.
5. The store registry has a `cell_id` column from day one.

### 7.7 Store registry and lifecycle

**Handle.** Every store has a permanent handle, unique without regard to case, which names its free address `<handle>.<STORES_DOMAIN>` (DOM-001). A handle is 3 to 40 characters: lowercase ASCII letters, digits and single hyphens, starting with a letter and ending with a letter or digit. The double hyphen is excluded, which also rules out punycode (`xn--`). Names the platform serves under the stores domain, or that would mislead, are reserved: `admin`, `api`, `cdn`, `www`, `mail`, `console`, `status`, `login`, `checkout` and others; the list is `RESERVED_HANDLES` in the tenancy module.

**Creation and provisioning.** Owners and admins of an organization create its stores. One transaction registers the store in `trial` with its platform domain. Then provisioning runs its steps, each in the store's tenant transaction and each a no-op when its data exists, so the pipeline can run again after a failure. It marks the store provisioned and writes `store.created` to the outbox once. P1 provisions the settings row and the counters; later phases add steps.

**Lifecycle (TEN-006).** A store's status changes only along these transitions; any other is refused with `conflict`, and every change writes `store.status_changed`.

| From | To | Typically because |
| --- | --- | --- |
| `trial` | `active` · `past_due` · `suspended` · `closed` | Paid for, or the trial ended unpaid; suspended by staff; closed by the owner |
| `active` | `past_due` · `suspended` · `closed` | A period began that nobody paid for; suspended; closed |
| `past_due` | `active` · `suspended` · `closed` | Paid; suspended after seven days without payment; closed |
| `suspended` | `active` · `closed` | Paid, when it was not paid for; reinstated by staff; closed |
| `closed` | `active` · `suspended` | Reopened by the owner within 30 days of closing (security §9), to where its subscription puts it; later, refused |

Entering `closed` records `closed_at`; reopening clears it.

**Who suspended it.** `suspended_by` is `billing` or `platform`. A payment lifts the first only. A closed store keeps it, so closing and reopening is no way out, and staff can take over a suspension by `billing`.

**Following the subscription (P7-WP3).** The billing module knows nothing of a store's status. The worker's subscriber `tenancy.follow_subscription` hears `subscription.changed`, reads the subscription as it is by then, and moves the store: `active` or `trialing` to a running store, `past_due` to `past_due`, `canceled` to `suspended`. An unpaid period has seven days of grace, counted from the day the platform noticed. While the platform has no way to be paid (no `BillingProvider`), no subscription ends.

**Out of service.** A `suspended` or `closed` store has no storefront. In its admin everything can be read, and changes answer `403 store_out_of_service`, except those a route contract allows with `worksWhile`: paying, exports, closing and reopening. Work that writes to shoppers or publishes (abandoned checkouts, review requests, product feeds, scheduled publishing, low-stock alerts) leaves these stores out.

**The end.** 30 days after closing, `scheduled.store_deletion` deletes the store's files, search documents and rows (security §9). `deleted_at` is set last, and from then on the store is not found by anybody.

## 8. Key flows

### 8.1 Storefront page view

```mermaid
sequenceDiagram
    participant B as Browser
    participant E as Edge CDN
    participant SF as Storefront
    participant A as API
    participant DB as PostgreSQL
    B->>E: GET product page on the store domain
    alt Cached for this host and path
        E-->>B: 200 from cache
    else Cache miss
        E->>SF: Forward request with Host header
        SF->>A: Resolve host to store (cached)
        A-->>SF: Store profile and published theme
        SF->>A: Template, product and section data in parallel (tagged, cached)
        A->>DB: Tenant-scoped queries under row-level security
        DB-->>A: Rows
        A-->>SF: JSON with cache tags
        SF-->>E: Streamed HTML with cache headers
        E-->>B: 200
    end
```

The HTML is identical for every visitor. Cart count and signed-in state are filled in by the browser after load, so cookies never fragment the cache.

### 8.2 Admin write with events

```mermaid
sequenceDiagram
    participant U as Admin app
    participant A as API
    participant DB as PostgreSQL
    participant W as Worker
    participant X as Subscribers
    U->>A: PATCH product with If-Match version
    A->>A: Authenticate, check membership and permission
    A->>DB: BEGIN, set tenant, update product, insert outbox event, COMMIT
    A-->>U: 200 updated product
    W->>DB: Poll outbox with SKIP LOCKED
    W->>X: Publish product.updated to subscriber queues
    X->>X: Reindex search, invalidate storefront cache, deliver webhooks
```

The checkout flow has its own document: [Commerce flows §4](06-commerce-flows.md#4-checkout-and-order-creation).

## 9. Caching

| Layer | Holds | Key includes | Freshness |
| --- | --- | --- | --- |
| **CDN** | Public storefront HTML, static assets, transformed images | Host, path, normalized query | `s-maxage` with `stale-while-revalidate`; pages tagged with their store, purged by that tag when events arrive (storefront §8.1) |
| **Storefront data cache** (shared, in Valkey) | Storefront API responses (rendered segments are not cached: storefront §8.1) | Store and request URL; cache tags: store, theme, product, collection, menu, page | Tag invalidation driven by events, by Valkey's clock; five minutes as a backstop |
| **API read cache** | Hot Storefront API reads: store profile, theme, menus, product by handle | Store, resource, version | Event invalidation plus a short TTL as a safety net |
| **Host map** | Hostname → store | Hostname | 60 s in process, backed by Valkey; invalidated on domain changes; negative results cached briefly |
| **Entitlements and flags** | Per-store plan data; every flag; whether a user is platform staff | Store; none; user | 60 s in each process, plus invalidation on change: the writer publishes it on a Valkey channel after its commit, every process drops the entry, and a process that was cut off from Valkey empties these caches when it reconnects |
| **Browser** | Fingerprinted static assets | URL | Immutable, one year |

Rules: a cache key always includes the store or host; responses that set cookies are never cached; private routes (`/cart`, `/checkout`, `/account`) send `no-store`; the 5-second propagation target (NFR-PERF-10) is met by event-driven invalidation, with TTLs only as a backstop.

## 10. Asynchronous processing

### 10.1 Transactional outbox

1. A use case changes state and inserts its domain events into `outbox_events` in the same transaction (`recordEvent` in `apps/api/src/runtime/events`, which checks the data against the event's contract, API design §11). Each event records its actor (type and identifier).
2. The outbox relay (in the worker, every half second, and batch after batch while there are events) publishes in three steps, so that no transaction stays open across a call to Valkey:
   1. *Claim*: in one transaction, it locks the oldest free events with `FOR UPDATE SKIP LOCKED` and sets a 30-second lease (`claimed_until`) on them. Another relay skips them until the lease runs out, and the lease is checked again on the locked row, so two relays never hold the same event.
   2. *Publish*: it adds one delivery job per event and subscriber to the `events` queue, under the job identifier `evt-<subscriber>-<event id>`, which BullMQ keeps once.
   3. *Mark*: in a second transaction, it sets `published_at` and `published_to` on each event whose lease is still its own, and records in `outbox_streams` the last event each subscriber was published of each aggregate.

   A relay that stops between the steps leaves its lease to run out. Another relay then publishes the same jobs, which BullMQ keeps once and consumers process once. The gauge `sb.outbox.lag` is how long the oldest unpublished event has waited.
3. Subscribers register with the worker (`EVENT_SUBSCRIBERS`). Each has a name of the form `<module>.<purpose>`, the events it handles at the versions it understands, and a handler. A delivery records the event in `processed_events` under the subscriber's name, then runs the handler, in one transaction. A repeated delivery finds the record and does nothing, and a failed handler takes its record back with it. An event of a store is handled in a unit of work of that store.

   The first subscriber is `catalog.collection_membership` (CAT-005). On `product.created`, `product.updated` and `inventory.level_changed` it matches the product against the store's automated collections, which it locks `FOR SHARE` before the product `FOR UPDATE`. On `product.deleted` it removes the product from every collection. On `collection.created` and `collection.updated` it rebuilds a collection whose `rules_revision` is ahead of its `membership_revision`, locked `FOR UPDATE`, in batches of 500 products. A rebuild's own `collection.updated` finds the revisions equal and stops there. Stock comes from the inventory module through `CollectionStockRegistry`, since the catalog cannot import a module above it. `pnpm platform collections rebuild <store>` marks every automated collection stale and announces it.

This gives at-least-once delivery with effectively-once processing, no events for rolled-back transactions, and no lost events when a process crashes.

**Ordering per aggregate.** Only the oldest unpublished event of an aggregate can be claimed, so an aggregate's events are published in order. Each delivery names the event of the same aggregate the subscriber was published before (`after`, from `outbox_streams`). While the subscriber has not handled that event, the delivery puts itself off for two seconds without spending an attempt, up to 150 times (about five minutes). After that it fails like any other attempt. Retries therefore never let a later event overtake an earlier one.

### 10.2 Queues

| Queue | Work | Notes |
| --- | --- | --- |
| `events` | Outbox fan-out to subscribers | Ordering preserved per aggregate (§10.1); 8 attempts, exponential backoff from 2 s |
| `email` | Rendering and sending: one job per email of the log (`email.notification`, P4-WP10); a shopper's sign-in code is made here, so the queue never holds it (`email.customer_sign_in_code`) | Rate-limited per provider |
| `search-index` | Syncs of each store's queued changes (`search-index.sync`), reindexes of a store (`search-index.reindex_store`) and of every store (`search-index.reindex_all`, `search-index.reindex_build`), consistency checks (`search-index.check`) | One job at a time across every worker (BullMQ global concurrency 1), so that index writes never overtake each other; long work is a chain of short jobs; rebuildable from the database (§11) |
| `storefront-cache` | Tag invalidation in the storefront's shared cache and the CDN purge of an event's store (`storefront-cache.invalidate`, P3-WP9) | Enqueued by the `storefront.invalidate_cache` subscriber after the event's unit commits; 8 attempts, exponential backoff from 250 ms, for the five seconds of NFR-PERF-10 |
| `payments` | Asking a provider about an open payment (`payments.check`), processing a notification (`payments.process_notification`); P4-WP6. Making an order of a payment or opening its cart again (`payments.settle_checkout`), at every outcome and at the end of the payment's time; P4-WP7 | Serialized per payment by a lease on the session's row, never by a transaction held open; 6 attempts, exponential backoff from 30 s. A check comes back every minute for five minutes, then every five, until the payment ends |
| `media` | File inspection (`media.inspect`), cleanup per store (`media.cleanup`) | Each step of a job runs in its own unit of work, so no transaction stays open while the job reads or writes object storage |
| `bulk` | Imports and exports (`bulk.run`), cleanup per store (`bulk.cleanup`) | At most two running jobs per store, claimed under a per-store advisory lock; a job over the cap is enqueued again 15 s later. Resumable: an import records its position in the unit of work of each product it writes, and a retry starts after it; an export starts again. Each step runs in its own unit of work, so no transaction stays open while a job reads object storage or fetches an image |
| `scheduled` | Reservation reaper (each store's locked carts whose payment is over, hourly, `scheduled.checkout_sweep`, P4-WP7; since P4-WP12 also what its payment providers still hold), abandoned-checkout detection (`scheduled.abandoned_checkouts`, every ten minutes for each store, P6-WP3), retention (each store's expired carts nightly, `scheduled.cart_cleanup`, P4-WP2; ended sign-in codes and sessions, `scheduled.customer_sign_in_cleanup`, P4-WP3), payments nobody finished and old provider notifications (`scheduled.payment_nightly`, P4-WP6), payments without an order and stuck refunds of every store, every five minutes (`scheduled.payment_integrity`, P4-WP12), rollups | BullMQ job schedulers: one job per tick, whichever worker takes it |
| `dead-letter` | Jobs that failed for good, kept for inspection | Never consumed; see §10.3 |
| `webhooks-out` | Outbound webhook deliveries (`webhooks-out.send`, P8-WP2) | One run at a time per webhook, held by a lease on its row, sends up to five deliveries together outside any transaction; the next run is queued for when the next one is due. What is due is in the database, so a lost job loses no delivery. Backoff up to 48 h |

A job definition may carry a schedule: a cron pattern in UTC. Every worker registers the schedules of its jobs at start (`upsertJobScheduler`, keyed by the job's name), and BullMQ keeps one of each. The first scheduled jobs are:

- `scheduled.store_deletion` (daily at 02:35 UTC): runs as `sb_system` and deletes the data of stores that closed 30 days ago, and after ten years what had been kept of them (security §9). A new tenant table has to be placed in `system/store-tables.ts`, which a test checks.
- `scheduled.partitions` (daily at 03:15 UTC): runs as `sb_system`, so that every partitioned table keeps its partitions a year ahead (data model §1.5).
- `scheduled.returned_email` (every 5 minutes): reads what mail servers sent back to the bounce mailbox, when there is one (P4-WP10, ADR-022).
- `scheduled.email_log_cleanup` (daily at 05:40 UTC): a job for each store deletes its emails of more than 90 days ago (security §9).
- `scheduled.retention` (daily at 04:05 UTC): drops the months of the audit logs, the outbox and the visits that are past security §9, and deletes rows that expired in tables of no single store.
- `scheduled.identity_cleanup` (daily at 03:40 UTC): deletes ended sessions and spent emailed tokens (security §9).
- `scheduled.segment_counts` (hourly at :25): a job for each store counts its segments' customers again (P6-WP1). It and later work of every store on a timetable use `EveryStoreProcessor`, which makes one job per store and period however often the tick is tried.
- `scheduled.count_visits` (hourly at :05): a job for each store counts the visits of its last three days again (P6-WP4).
- `scheduled.product_feeds` (hourly at :25): a job for each store on the `bulk` queue makes the product feeds that are on and six hours old (P6-WP5).
- `scheduled.held_payments` (hourly at :15): a job for each store reminds staff of payments whose hold ends within a day, and follows those the provider gave back (P6-WP7).
- `scheduled.publish_products` (every ten minutes): a job for each store publishes its drafts whose `publish_at` has come (P6-WP8).
- `scheduled.webhooks_resume` (every ten minutes): a job for each store asks again for the webhook deliveries that are late by more than a minute (P8-WP2), and removes the webhooks of apps that were uninstalled three days before (P8-WP3).
- `scheduled.review_requests` (daily at 09:20 UTC): a job for each store asks the shoppers of orders that were sent some days ago for a review, where the store asks (P6-WP8).
- `scheduled.low_stock` (hourly at :05): a job for each store in which it is eight in the morning finds what fell to its threshold since the day before (P6-WP8).
- `scheduled.consent_cleanup` (daily at 04:10 UTC): a job for each store deletes its records of consent of more than two years ago (security §9).
- `scheduled.media_cleanup` (daily at 04:20 UTC): pages through the stores and queues one `media.cleanup` job for each (§12).
- `scheduled.search_consistency` (hourly at :35): pages through the stores and queues one `search-index.check` job for each (§11).
- `scheduled.bulk_cleanup` (daily at 04:40 UTC): pages through the stores and queues one `bulk.cleanup` job for each, which deletes the store's jobs and their files 7 days after creation, fails jobs that have not moved for an hour, and enqueues again jobs queued for an hour.

### 10.3 Job rules

Jobs are idempotent, carry `storeId` and a small payload of identifiers (never large blobs), validate their payload against a schema, have a bounded runtime, and retry with exponential backoff. A job that cannot succeed (an invalid payload, an unknown job, or an `UnrecoverableError`) fails at once. A job that waits for another puts itself off without spending an attempt (`JobContext.retryLater`).

When a job fails for good, the worker reports it to error tracking and copies it to the `dead-letter` queue, with its queue, name, identifier, data, reason and attempt count. The size of that queue is observed like every queue's, so an alert can watch it. Operators use `pnpm events`:

- `pnpm events status`: the outbox (unpublished, claimed, oldest age) and the job counts of the `events` and `dead-letter` queues.
- `pnpm events dead-letters`: the dead letters, oldest first.
- `pnpm events retry <id>` or `pnpm events retry --all`: runs the failed job again and removes its dead letter.
- `pnpm events discard <id>`: removes a dead letter whose job needs no retry.

## 11. Search

- Storefront search and collection filtering are served by the search engine; admin list screens query PostgreSQL directly, where strong consistency matters.
- One shared index per document type, with `store_id` as a filterable attribute. Every query has the store filter injected on the server; clients never query the engine directly.
- The indexer subscribes to product, inventory and collection events, batches updates, and can rebuild any store's documents from the database with no moment without results.
- **Index.** `<SEARCH_INDEX_PREFIX>_products` (default `sb_products`), one document per live product, keyed by the product's UUID: title, handle, status, vendor, type, tags, options and their values (`option_values`, searched), each value with its option as `Name:Value` (`option_pairs`, filtered and counted, since P3-WP7), the lowest and highest price of its live variants (minor units), whether any variant can be bought (inventory's rule), its collections (TypeIDs), its first image, and its dates. The settings are code (`search/domain/index-settings.ts`); the worker applies them when the engine's differ. `sort` is the first ranking rule, so a sorted search is strictly in that order, and relevance decides without a sort. The worker uses an application key limited to documents, indexes, settings, search, stats and tasks, never the master key. Documents written before P3-WP7 have no `option_pairs`: `pnpm platform search reindex --all` once after the release adds them.
- **Store filter.** Reads go through the `SearchEngine` port, whose every method that reads documents takes the store and puts `store_id = "<store>"` first in the filter; callers pass typed criteria, never filter text, and every value is quoted and escaped.
- **Following changes.** The subscriber `search.index_products` records each changed product or collection (a variant's change as its product's) in the store's `tenant.search_index_queue`, in the event's transaction, and once that commits asks for a sync of the store a moment later (BullMQ deduplication, so requests while a sync waits are one job, and a request while it runs is kept as one more). A sync reads the oldest queued changes, builds the documents in short units of work, writes them (and removes those of deleted products) between units, waits until the engine has applied the write, and only then removes the queued rows at the revision it read: a change made meanwhile stays queued. A changed collection rewrites only the products whose membership the index has wrong (held but not named, or named but no longer held).
- **Reindexing.** A store is reindexed in place, page by page, then its documents whose products are gone are pruned. Every store is reindexed into a new index `<index>_<run>` with the same settings: a flag in Valkey names it, every sync also writes to it while the flag is set, and at the end the engine swaps the two indexes atomically and the old one is dropped. The flag is also the lock (one reindex of every store at a time), expires an hour after its last page, and a run that lost it stops without swapping. Operators start reindexes with `pnpm platform search reindex <store> | --all` (audited).
- **Consistency.** Hourly, each store's live product count is compared with its document count. A store with queued changes gets its sync requested again (a lost request is found within the hour); a store whose counts differ with nothing queued has drifted and is reindexed. Metrics: `sb.search.consistency.checks` by `outcome` (`consistent`, `drift`, `pending`) and `sb.search.consistency.drifted_documents`.
- **Reading** (P3-WP7). The Storefront API's collection products with filters or facets, `/search` and `/search/suggest` ask the engine for identifiers only, outside any unit of work, and read the products from the catalog in the engine's order (API design §10.3). Facets are disjunctive: each facet filtered by is counted in a request of its own without its filter, and option facets come from `option_pairs`, grouped by name case aside.
- If the engine is unavailable, the API answers `503` to filters, facets, search and suggestions. Collection pages then ask again without filters and show the collection from the database, in its own order, with a notice; search shows a temporary notice; predictive search says suggestions are unavailable (storefront §9).

## 12. Media

1. The client asks the API for an upload slot (`POST /media/uploads`): the declared type and size are checked, a `pending` media record is created, and the answer holds a pre-signed `PUT` URL valid for 15 minutes. The signature covers the content type and length, so the upload cannot carry another type or size.
2. The browser uploads directly to object storage.
3. The client confirms (`POST /media/{id}/complete`). The media becomes `processing` and the API answers `202` at once; the worker's `media.inspect` job inspects the file outside any transaction: it reads at most the size limit, sniffs the real type, measures the image (refusing more than 50 megapixels or a side over 16,384 pixels, read from the header, without decoding), and sanitizes SVG, writing the clean file back. Once the file is stored as it will be shown, the worker asks imgproxy for the image squeezed into one pixel, as a PNG, and reads that pixel: the image's color on average, which pages show in its place while it loads (P3.8.4). An image transparent anywhere gets none, and an unanswered request only leaves the color unknown, never failing the inspection. The media becomes `ready`, with its real type, dimensions, SHA-256 checksum and color, or `failed` with a reason, and a refused file is removed at once. Images imported by address (P2-WP7) are measured the same way. The client polls the media until it settles.
4. Images are served through the CDN from imgproxy, which resizes and converts on demand using signed URLs; originals are never public. A ready image offers a 320-pixel square thumbnail, cropped around its focal point, and widths of 320 to 2,560 pixels up to its own width (vector images up to 1,280), all as WebP.

Storage layout: `stores/{store_id}/media/{media_id}/original`. Deleting media hides it at once; the nightly cleanup (§10.2) removes the files of deleted media, then their rows, together with uploads abandoned for a day and failed uploads older than a day, and asks again for inspections that have waited an hour. Per-store usage (bytes and files of ready media) is counted in `media_storage_usage` for plan limits.

## 13. Integration ports

Every external capability is an interface owned by a module, with one or more adapters. Adding a provider never changes core code.

| Port | Owner | First adapter | Later adapters |
| --- | --- | --- | --- |
| `PaymentProvider` | `payments` | Zarinpal (reference, [ADR-021](../adr/0021-zarinpal-reference-gateway.md)) and Zibal ([ADR-024](../adr/0024-zibal-second-gateway.md)); a fake one in tests. Manual methods need no adapter | Further gateways, with hosted fields or a redirect |
| `BillingProvider` | `billing` | Zarinpal with the platform's own merchant ID, one payment per invoice ([ADR-025](../adr/0025-platform-keeps-subscriptions.md)); a fake one in tests | Direct debit; a hosted subscription service where one may be used |
| `TaxProvider` | `tax` | Manual rate tables | Automated tax services |
| `ShippingRateProvider` | `shipping` | Zone and rate tables | Carrier APIs |
| `EmailProvider` | Runtime (`apps/api/src/runtime/email`); `notifications` adds templates, the delivery log and the reading of returned email (P4-WP10) | SMTP: Mailpit locally, any relay elsewhere (ADR-022) | A hosted provider |
| `SmsProvider` | `notifications` | — (P9) | Market-specific |
| `SearchEngine` | `search` | Meilisearch | OpenSearch |
| `ObjectStorage` | `media` | S3-compatible | Any S3-compatible service |
| `ImageTransformer` | `media` | imgproxy | CDN image services |
| `DomainProvider` | `domains` | Edge custom-hostname API | Self-hosted on-demand TLS |
| `CdnProvider` | `storefront` (its invalidation worker, P3-WP9) | None: purges nothing until a CDN is chosen (D3, D4) | Edge purge API, others |
| `KeyManagement` | Runtime (`apps/api/src/runtime/security/key-management.ts`), used by `payments` and `identity` | A key ring in the process's settings (`CREDENTIAL_KEYS`, P4-WP6); a cloud key service with P0-WP8 | Others |
| `BotChallenge` | `identity` | No-op (until a hosted provider is chosen, P0-WP8) | Edge challenge widget, others |
| `ExternalIdentityProvider` | `identity` | Any OpenID Connect provider, by its discovery document (`OIDC_*`); off unless set (P7-WP5) | Several at once, SAML |
| `BreachedPasswordChecker` | `identity` | Offline list of common passwords (until a hosted provider is chosen, P0-WP8) | k-anonymity range API |
| `AnalyticsStore` | `analytics` | PostgreSQL rollups | Columnar database |
| `FeatureFlags` | `platform` | Database-backed, via OpenFeature | Dedicated flag service |
| `PdfRenderer` | Runtime (`apps/api/src/runtime/pdf`), used by `orders` | pdfkit in the API's process, with its own right-to-left layout and fonts that ship with it (P6-WP7) | A rendering service |

## 14. Configuration, flags and entitlements

- **Configuration** comes from environment variables, validated at start-up against a schema; a process with invalid configuration refuses to start. Secrets come from the secret manager, never from the repository.
- **Feature flags** control rollout (per store, percentage, staff-only) and act as kill switches. They are temporary and removed once a feature is fully released. A disabled flag is off for everyone; an enabled one is on for everyone without rules, otherwise wherever one of its audiences matches (listed stores, a stable share of stores, platform staff). Code asks the `FeatureFlags` port, which evaluates through the OpenFeature API; platform staff change flags with `pnpm flags` until the platform console (P7), and every change is audited.
- **Entitlements** express what a plan allows. They are permanent business rules, checked through `EntitlementsService` at the point of use: a plan's values, with the platform's unexpired overrides for the store. An organization's `stores.max` is the highest among its open stores.

## 15. Failure behavior

| Failure | Shopper and merchant impact | System behavior |
| --- | --- | --- |
| API unavailable | Cached storefront pages keep working; cart, checkout and admin do not | CDN serves stale content; dynamic actions show a clear retry message |
| Search engine unavailable | Search and filters degraded | Database fallback for collection listing; notice on search |
| Valkey unavailable | Background work pauses | Events accumulate safely in the outbox; rate limiting falls back to conservative in-process limits; sessions validated from PostgreSQL. A server that takes connections and answers nothing counts as unavailable after 500 ms. Checkout keeps working in both cases (`payment-faults.int.test.ts`, P4-WP12) |
| Payment provider unavailable | That payment method is unavailable | Circuit breaker hides the method; other methods remain; alert |
| Email provider unavailable | Emails are late | Queue retries; orders unaffected |
| Worker unavailable | Emails, indexing and cache invalidation are late | Durable outbox and queues; alert on lag; TTL backstop on caches |
| Database failover | Brief write unavailability | Bounded retries; recovery within NFR-AVAIL-02 |

## 16. Evolution path

Nothing below is built until its trigger is observed.

| Trigger | Change |
| --- | --- |
| Checkout latency or release risk is dominated by unrelated modules | Deploy `cart`, `checkout`, `payments` and `orders` as a separate process from the same repository |
| Search index or relevance needs outgrow one node | Move to a clustered engine behind the `SearchEngine` port |
| Analytics events exceed about 50 million rows per month, or dashboards miss their latency target | Move the `AnalyticsStore` to a columnar database |
| Primary database sustained above 60% CPU after replicas and indexing, or stores approach the cell capacity | Introduce cells |
| Event throughput or replay needs exceed queues | Introduce a log-based broker behind the event bus interface |
| Origin rendering cost becomes material | Regional storefront deployments or edge rendering |
| Third-party themes and apps (P8) | Decide the isolated execution model by ADR before opening the platform |
