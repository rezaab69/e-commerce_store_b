# 0001 — Foundational Decisions

- **Status:** Accepted as the baseline · open to challenge until P0-WP1 starts
- **Date:** 2026-11-15
- **Scope:** the decisions that shape the whole system, recorded together at inception. Later decisions get one file each ([process](README.md)).

Each record follows the same shape: context, decision, alternatives, consequences, and the condition that should reopen it.

---

## ADR-001 — Modular monolith in TypeScript

**Context.** The domain is broad — catalog, checkout, themes, billing — and the team is small. Correct checkout needs transactions that span cart, inventory and orders.

**Decision.** One backend codebase on NestJS, deployed as an HTTP process and a worker process. Modules own their tables, expose a public interface, and interact only through that interface or through domain events. Boundaries are enforced by tooling in CI.

**Alternatives.** *Microservices from the start* — operational cost, distributed transactions in the order path, slower change. *An unstructured monolith* — boundaries erode, and later extraction becomes a rewrite.

**Consequences.** Simple operations, real transactions where they matter, cheap refactoring. One deployable means a shared blast radius, mitigated by canary releases, feature flags and per-tenant limits. The discipline depends on the boundary checks staying switched on.

**Revisit when** a trigger in [System architecture §16](../architecture/01-system-architecture.md#16-evolution-path) is observed.

---

## ADR-002 — Shared database with a tenant key and row-level security

**Context.** Thousands of small stores must share infrastructure. Isolation between them is the top security requirement. Operating cost must not grow with the number of stores.

**Decision.** One PostgreSQL database and schema for all stores. Every data-plane row carries `store_id`. Forced row-level security is a second enforcement layer, independent of application code; composite foreign keys carry the tenant; the runtime database role cannot bypass the policies. The design follows the cell-ready rules so stores can later be spread across several copies of the data plane.

**Alternatives.** *Schema per tenant* — migrations, catalog size and connection pooling do not scale to thousands of tenants. *Database per tenant* — cost and operations per store. *Shared schema without row-level security* — isolation would rest on application code alone.

**Consequences.** Lowest cost per store; one migration path; defense in depth. Every index and query carries the tenant key. Noisy neighbors need explicit limits. Restoring a single store is harder (P9). Cross-store system work needs a privileged path that must be kept small and audited.

**Revisit when** a customer requires dedicated infrastructure (answer: a dedicated cell) or one cell's capacity is reached (answer: more cells).

---

## ADR-003 — Build the commerce core in-house

**Context.** Open-source commerce engines would shorten the start for catalog and orders.

**Decision.** Build the commerce core in-house, borrowing proven domain models.

**Alternatives.** *Adopt Medusa, Saleor or Vendure* — each is designed as a single-tenant deployment or around shared-catalog channels. Shared-schema multi-tenancy with row-level security, per-store entitlements and the theme engine would cut through the whole engine; every upgrade would then be a fork merge.

**Consequences.** Full control of the data model and tenancy, in one coherent codebase. More to build and get right in P2 and P4, offset by the mandatory test suites and by reusing well-known models.

**Revisit when** the strategy changes to single-tenant deployments for large customers.

---

## ADR-004 — PostgreSQL as the only system of record; Drizzle with SQL migrations

**Context.** The design relies on row-level security, partial unique indexes, composite foreign keys, conditional atomic updates, `SKIP LOCKED` and partitioning.

**Decision.** PostgreSQL 18 is the only system of record; search, caches and analytics are derived from it. Database access uses Drizzle (the 0.45 line) for typed schema and queries. Migrations are reviewed SQL files. ORM usage is confined to `packages/db` and each module's infrastructure layer.

**Alternatives.** *Prisma* — less direct control over the SQL features this design depends on. *Kysely with hand-written migrations* — a sound fallback. *A document database* — a poor fit for relational, transactional commerce data.

**Consequences.** Typed, transparent, SQL-first data access. Drizzle is pre-1.0 with 1.0 in beta, so one contained upgrade is expected.

**Revisit when** Drizzle 1.0 is stable (planned upgrade), or if Drizzle blocks a needed PostgreSQL feature (move to the fallback).

---

## ADR-005 — API-first REST with contracts in code

**Context.** The admin, the storefront, headless storefronts and third-party apps all need the same capabilities. A public API must be complete, stable and documented.

**Decision.** REST with JSON. Every route is a contract — Zod schemas, permission, errors — in `packages/contracts`. Validation, TypeScript types and OpenAPI 3.1 are derived from it. First-party apps use only these APIs. The thin layer binding contracts to NestJS is in-house.

**Alternatives.** *GraphQL* — flexible reads, but harder caching, rate limiting and webhook parity, and a larger surface to secure; it can be added later over the same use cases. *RPC between first-party apps only* — would not yield a public API. *Third-party Zod–NestJS bridges* — do not support the current major versions ([Tech stack §3.2](../architecture/02-tech-stack.md#32-the-contract-layer-is-in-house)).

**Consequences.** One definition for validation, types and documentation; completeness guaranteed because the product itself depends on it. A small amount of contract infrastructure to own. Over-fetching is handled with `expand`.

**Revisit when** partners need GraphQL (P8).

---

## ADR-006 — Schema-driven React themes on a multi-tenant runtime; section-based editor

**Context.** Merchants must customize safely without code; storefronts must be fast; the editor preview must be exact.

**Decision.** Themes are packages of React components with typed schemas. A store's design is data: JSON templates of sections and blocks, validated against those schemas. One Next.js application renders every store, resolved by host. The editor is section-based and previews the real runtime in draft mode.

**Alternatives.** *A template language in the style of Liquid* — the safest way to run third-party themes, but it means building a language, an object model and tooling, with weaker interactivity. *A free-form canvas editor* — maximum freedom, but responsive, accessible and fast output cannot be guaranteed, and it costs far more to build. *Adopting an open-source page builder as the document model* — would hand the platform's core data format to a dependency.

**Consequences.** Type-safe themes; code shared by editor and storefront; enforceable performance and accessibility rules. Third-party themes need an explicit execution and review model (P8). Merchants cannot edit theme code in v1.

**Revisit when** P8-WP4 decides the third-party theme model.

---

## ADR-007 — Identity built in-house, with two realms

**Context.** There are two populations: merchants and staff, with one global login each; and shoppers, potentially millions, whose accounts exist per store and must be isolated per store.

**Decision.** An identity module owns merchant users, sessions and MFA. Shoppers are per-store customer records with one-time-code sign-in. Sessions are opaque and stored server-side. Hashing, one-time passwords and passkeys use small audited libraries.

**Alternatives.** *A hosted identity provider* — per-user pricing at shopper scale, awkward per-store user pools, data-residency questions. *An authentication framework* — assumes globally unique users, which conflicts with per-store shoppers. *Stateless token sessions* — harder revocation and rotation.

**Consequences.** A model that fits the tenancy exactly; revocable sessions; no per-user fees. Security-critical code is ours: mandatory code-owner review, dedicated tests and a penetration test.

**Revisit when** merchants need enterprise single sign-on — add federation rather than replace the module.

---

## ADR-008 — Payments through a provider port, merchant-owned accounts, hosted fields

**Context.** Payment needs differ by market. Handling card data or funds brings heavy regulatory obligations.

**Decision.** Payments run through a `PaymentProvider` port. Merchants connect their own provider accounts and are merchant of record. Card data is entered only in provider-hosted fields. A reference card adapter and manual methods ship first; every adapter must pass a shared conformance suite.

**Alternatives.** *The platform as payment facilitator from day one* — more revenue, but licensing, compliance and risk the project should not carry at launch. *Storing or relaying card data* — never.

**Consequences.** PCI scope limited to SAQ A; any market's provider can be added without touching checkout. No payment revenue in v1; merchants must onboard with a provider; provider differences are absorbed by the port.

**Revisit when** platform payments are scheduled (P9, epic E5).

---

## ADR-009 — Transactional outbox with queues on Valkey

**Context.** Modules must react to each other's changes reliably, without distributed transactions, and without events for changes that were rolled back.

**Decision.** Domain events are written to an outbox table in the same transaction as the change. A relay publishes them to BullMQ queues on Valkey. Consumers are idempotent.

**Alternatives.** *A log-based broker such as Kafka* — operational weight not justified at v1. *Cloud-specific queues* — coupling, and the outbox is still needed. *PostgreSQL-only queues* — simpler, but a Redis-protocol store is needed for caching and rate limiting anyway.

**Consequences.** At-least-once delivery with effectively-once processing; PostgreSQL remains the durable source of events. Ordering is guaranteed only per aggregate. Valkey is an operational dependency for asynchronous work.

**Revisit when** event throughput or replay needs exceed what queues provide.

---

## ADR-010 — Dedicated search engine for the storefront; PostgreSQL for the admin

**Context.** Shoppers expect typo-tolerant search and fast faceted filtering. Staff need exact, immediately consistent lists.

**Decision.** Storefront search and filtering use Meilisearch, fed by domain events. Admin lists query PostgreSQL. The engine sits behind a `SearchEngine` port, with a mandatory server-side store filter.

**Alternatives.** *PostgreSQL full-text search only* — not enough typo tolerance or facet performance. *OpenSearch from the start* — heavier to operate; it is the scale path.

**Consequences.** Storefront search is eventually consistent by seconds and can always be rebuilt. One more service to operate.

**Revisit when** index size or relevance needs outgrow a single node.

---

## ADR-011 — UUIDv7 identifiers exposed as TypeIDs; money as integer minor units

**Context.** Identifiers must be unique across cells, safe to expose, and index-friendly. Money must be exact.

**Decision.** Primary keys are UUIDv7. APIs expose them as TypeIDs with a type prefix. Money is an integer count of minor units with a currency code; all calculations go through one pricing package.

**Alternatives.** *Sequential integers* — enumerable and location-bound. *UUIDv4* — poor index locality. *Decimal money* — rounding ambiguity at boundaries. *Floating point* — never.

**Consequences.** Sortable, self-describing identifiers and exact arithmetic. An encoding step at the API boundary; currency exponents must be handled explicitly.

**Revisit when** — not expected.

---

## ADR-012 — The admin is a static single-page app

**Context.** The admin needs no search-engine visibility and no server rendering. It should prove the API is complete.

**Decision.** The admin is a Vite-built React single-page app served as static files, talking only to the public APIs. The storefront is a separate Next.js application.

**Alternatives.** *Next.js for the admin too* — one framework, but it adds a server runtime the admin does not need and tempts server-side shortcuts around the API.

**Consequences.** Simple hosting, fast interaction, guaranteed API completeness. Two front-end build setups; shared UI code must work in both.

**Revisit when** — not expected.

---

## ADR-013 — Custom domains through an edge provider behind a port; stores on a separate domain

**Context.** Every store needs HTTPS on its own domain, issued and renewed automatically. Merchant-controlled pages must never share a site with the admin or with each other.

**Decision.** Custom hostnames and their certificates are managed by the edge provider through a `DomainProvider` port. Stores are served under `STORES_DOMAIN`, a registrable domain separate from `PLATFORM_DOMAIN` and registered on the Public Suffix List.

**Alternatives.** *Self-managed on-demand certificates* — full control, more operations and more exposure; kept as the documented fallback. *Stores as subdomains of the platform domain* — cookie and session attack surface.

**Consequences.** Automatic TLS at scale with CDN and WAF in the same place; strong cookie isolation. A provider dependency ([R-08](../delivery/03-risk-register.md)); lead time for Public Suffix List inclusion.

**Revisit when** provider terms or limits change materially.

---

## ADR-014 — The cart is the checkout aggregate

**Context.** Checkout data — contact, addresses, shipping choice — belongs to the same purchase as the cart's lines. Two records would need constant synchronization.

**Decision.** One mutable record, the cart, carries everything up to payment. Creating a payment session locks it. Completing it creates an immutable order.

**Alternatives.** *A separate checkout record* — duplication and synchronization between cart and checkout.

**Consequences.** A single source of truth before the order; an abandoned checkout is simply a cart with an email and no order. Cart rows hold personal data and need retention rules; the table is write-heavy and needs cleanup.

**Revisit when** — not expected.

---

## ADR-015 — Managed cloud services, portable through ports

**Context.** A small team should not operate databases and queues. The launch market may constrain the choice of cloud.

**Decision.** Run on managed services, with AWS and Cloudflare as the reference deployment. Every external capability is reached through a port, and nothing in application code depends on a specific cloud.

**Alternatives.** *Self-hosting everything* — operational burden. *A serverless-only platform* — constraints on long-running workers and tight coupling.

**Consequences.** Reference infrastructure code for one cloud, documented equivalents for others. Portability must be defended in review: no provider SDK outside adapters.

**Revisit when** decision D3 (hosting and data residency) is made for the launch market.

---

## ADR-016 — One repository, trunk-based development

**Context.** Contracts, API, clients and themes change together.

**Decision.** A single repository with pnpm workspaces and Turborepo. Short-lived branches into an always-deployable `main`; unfinished work behind feature flags.

**Alternatives.** *Several repositories* — versioning and coordination overhead for a small team. *Long-lived branches* — integration risk.

**Consequences.** Atomic cross-cutting changes and one pipeline. CI must stay fast through caching and affected-only tasks.

**Revisit when** — not expected.

---

## ADR-017 — Analytics on PostgreSQL first

**Context.** Merchants need dashboards from the private beta, before there is enough data to justify another database.

**Decision.** Store first-party events in partitioned PostgreSQL tables with daily rollups, behind an `AnalyticsStore` port.

**Alternatives.** *A columnar database from the start* — the right tool at scale, but another system to run before there is data.

**Consequences.** Nothing new to operate in v1. A migration is expected once the thresholds in [System architecture §16](../architecture/01-system-architecture.md#16-evolution-path) are crossed.

**Revisit when** those thresholds are reached.

---

## ADR-018 — Checkout, order status and account pages are first-party

**Context.** These pages handle payment and personal data. Theme code and merchant custom code are, by design, less trusted.

**Decision.** Checkout, order status and customer-account pages are platform code inside the storefront app. They take branding from theme settings but render no theme sections, custom code or third-party scripts other than the payment provider's.

**Alternatives.** *Theme-controlled checkout* — maximum design freedom, at the cost of payment-page integrity and consistent conversion.

**Consequences.** A small, auditable payment surface and one optimized flow. Limited checkout customization in v1: settings and branding only.

**Revisit when** checkout extension points are scheduled (P9).

---

## ADR-019 — TypeScript pinned to 6.0.x

**Context.** On 2026-11-15 the registry's latest TypeScript is 7.0.2, but the NestJS tooling and typescript-eslint declare support only up to 6.0 ([Tech stack §3.1](../architecture/02-tech-stack.md#31-typescript-stays-on-60x)).

**Decision.** Pin `typescript ~6.0.3` across the workspace.

**Alternatives.** *TypeScript 7 with a different linter* — faster checks, but it leaves the NestJS tooling unsupported.

**Consequences.** A fully supported toolchain today, without the newer compiler's speed.

**Revisit when** typescript-eslint and the NestJS tooling declare TypeScript 7 support.
