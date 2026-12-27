# Infrastructure & Operations

> **Status:** Baseline v1.0 · **Date:** 2026-11-15 · **Related:** [System architecture](01-system-architecture.md) · [Tech stack](02-tech-stack.md) · [Security & compliance](07-security-and-compliance.md) · [ADR-013, ADR-015](../adr/0001-foundational-decisions.md) · [ADR-023](../adr/0023-staging-on-one-linux-server.md)

## 1. Principles

1. **Managed services first.** The team operates the product, not databases and queues.
2. **Portable by design.** Containers, PostgreSQL, a Redis-protocol store, S3-compatible storage and OTLP telemetry run on any major cloud. The reference deployment is AWS with Cloudflare at the edge; nothing in application code depends on either.
3. **Everything as code.** Infrastructure, pipelines, dashboards and alerts live in the repository and are reviewed like code.
4. **Environments are alike.** Local, staging and production differ in size and secrets, not in shape.
5. **Deploys are boring.** Small, frequent, automated, reversible.
6. **Observe from day one.** Every request is traceable before the first feature ships.

## 2. Environments

| Environment | Purpose | Data | Deployed by |
| --- | --- | --- | --- |
| **Local** | Development | Seeded demo stores | Developer, with Docker Compose |
| **CI** | Automated verification | Ephemeral containers per run | Pipeline |
| **Preview** (optional) | Review of a pull request | Seeded, ephemeral | Pipeline, per pull request |
| **Staging** | Integration, release rehearsal, load tests | Synthetic; provider sandboxes only | Automatically on merge to `main` |
| **Production** | Real merchants | Real; live providers | Promotion from staging |

Staging uses its own `PLATFORM_DOMAIN` and `STORES_DOMAIN`, so cookies, TLS and custom-hostname flows are exercised exactly as in production.

**Staging is one Linux server** ([ADR-023](../adr/0023-staging-on-one-linux-server.md)), described in `infra/staging/` and operated by its [runbook](../operations/staging.md). It runs the images of §6.2 with the services of the table in §4, in their self-managed form:

| Capability | On the staging server |
| --- | --- |
| Edge | Caddy: certificates by itself, stores' on their first visit and only for stores that exist; HSTS, compression, routes. No CDN |
| Application | Two slots of `api`, `worker`, `storefront`, `web`, `admin` and `platform-admin`; the edge points at one |
| Data stores | PostgreSQL, Valkey, Meilisearch and RustFS on a network without a way out; no port published |
| Images, email | imgproxy; Mailpit, which catches every email |
| Secrets | Made on the server by the first deployment, in files only root reads; each process gets its own |
| Monitoring | Prometheus with the rules of `infra/alerts/`, Alertmanager, Grafana with one overview, Jaeger; all reached through an SSH tunnel |
| Backups | A full copy each night and every change within five minutes, for a restore to any moment of seven days; a copy elsewhere is optional |

## 3. Local development

Application processes run on the host with hot reload; backing services run in containers.

| Component | Local address | Notes |
| --- | --- | --- |
| `api` | `http://localhost:4000` | HTTP process; `worker` runs alongside |
| `admin` | `http://localhost:5173` | Vite dev server |
| `platform-admin` | `http://localhost:5174` | Vite dev server; an account becomes staff with `pnpm platform staff grant` |
| `web` | `http://localhost:3001` | The platform's own site; Next.js dev server |
| `storefront` | `http://<handle>.stores.localhost:3000` | Any subdomain of `localhost` resolves locally in modern browsers |
| PostgreSQL 18 | `localhost:5432` | Roles and extensions created by the bootstrap script |
| Valkey | `localhost:6379` | — |
| Meilisearch | `localhost:7700` | — |
| Object storage emulator | `localhost:9000`, console `localhost:9001` | RustFS, S3-compatible, path-style addressing; bucket and its CORS rule created by the bootstrap script. The API's `STORAGE_*` settings default to it (`apps/api/.env.example`) |
| imgproxy | `localhost:8080` | Signed URLs with a development key; the API's `IMGPROXY_*` settings default to it |
| Mailpit | SMTP `localhost:1025`, inbox `http://localhost:8025` | Catches every outgoing email |
| Telemetry (optional profile) | Viewer `http://localhost:16686`, OTLP `http://localhost:4318`, metrics `http://localhost:8889/metrics` | Jaeger 2 as collector and trace viewer, started with `SB_TELEMETRY=true`; the apps export to it when `OTEL_EXPORTER_OTLP_ENDPOINT` points there |

Everyday commands (created in P0): `pnpm infra:up` · `pnpm db:migrate` · `pnpm db:seed` · `pnpm dev` · `pnpm test`. Container images are pinned to exact versions. The setup works on Windows (Docker Desktop with the WSL 2 backend), macOS and Linux.

## 4. Production topology

```mermaid
flowchart TB
    U["Shoppers and merchants"] --> EDGE["Edge: DNS, WAF, CDN, custom hostnames and TLS"]
    EDGE --> STATIC["Static hosting: admin and platform console"]
    EDGE --> LB["Load balancer"]

    subgraph NET["Private network across three availability zones"]
        LB --> API["api service"]
        LB --> SF["storefront service"]
        LB --> IMG["imgproxy service"]
        WK["worker service"]
        API --> POOL["Connection pooler"]
        WK --> POOL
        POOL --> PG[("PostgreSQL primary and standby")]
        API --> VK[("Valkey with replica")]
        WK --> VK
        SF --> VK
        API --> MS[("Meilisearch")]
        WK --> MS
        SF --> API
    end

    API --> OBJ[("Object storage")]
    WK --> OBJ
    IMG --> OBJ
    API --> KMS["Secrets and key management"]
    API --> EXT["External providers"]
    WK --> EXT
```

| Capability | Reference deployment | Portable alternative |
| --- | --- | --- |
| Container runtime | AWS ECS on Fargate; Kubernetes when scale justifies it | Any container platform |
| PostgreSQL | Amazon RDS or Aurora for PostgreSQL 18, multi-AZ, point-in-time recovery | Any managed PostgreSQL; self-managed with automated failover |
| Connection pooling | RDS Proxy or PgBouncer in transaction mode | PgBouncer |
| Valkey | Amazon ElastiCache for Valkey, with replica | Self-managed Valkey or Redis |
| Search | Meilisearch on a container with a persistent volume, or its managed service | Same |
| Object storage | Amazon S3 | Any S3-compatible service |
| Edge | Cloudflare: DNS, CDN, WAF, custom hostnames with automatic TLS, bot challenge | Another CDN plus self-hosted on-demand TLS |
| Secrets and keys | AWS Secrets Manager and KMS | A self-hosted secret manager |
| Email | Any SMTP relay behind `EmailProvider`, and an IMAP mailbox for returned email (D8, ADR-022): `SMTP_URL`, `EMAIL_FROM`, `BOUNCE_ADDRESS`, `BOUNCE_MAILBOX_URL`. The sending domain needs SPF, DKIM and DMARC records | Any provider with an API or SMTP |
| Telemetry | An OTLP-compatible backend for traces, metrics and logs; Sentry-compatible error tracking | Any OTLP backend |
| Pipelines and registry | GitHub Actions and a container registry | Any CI and registry |
| Infrastructure as code | OpenTofu or Terraform | — |

Network rules: only the edge reaches the load balancer; data stores have no public address; services reach each other on private addresses; outbound traffic from the worker to user-supplied destinations goes through the hardened fetcher and a dedicated egress path.

## 5. Domains, DNS and TLS

| Hostname | Serves | TLS |
| --- | --- | --- |
| `<PLATFORM_DOMAIN>` | The platform's own site (`apps/web`) | Edge certificate |
| `admin.<PLATFORM_DOMAIN>` | Admin app | Edge certificate |
| `api.<PLATFORM_DOMAIN>` | All APIs | Edge certificate |
| `console.<separate internal domain>` | Platform console, and the Platform API for it under `/api`; the staging server uses `console.<PLATFORM_DOMAIN>` | Edge certificate; access-restricted |
| `*.<STORES_DOMAIN>` | Every store's default address | Wildcard certificate |
| `cdn.<STORES_DOMAIN>` | Media and transformed images | Wildcard certificate; cookieless |
| Merchant custom domains | A store's own domain | Issued on the first visit and renewed per hostname by the edge, once ownership is proven |

**`STORES_DOMAIN` is a separate registrable domain** from `PLATFORM_DOMAIN`, and is submitted to the Public Suffix List as soon as decision D4 names it (P5.7.7, moved from P3), because inclusion takes time. Together these guarantee that no store page shares a site with the admin or with another store ([ADR-013](../adr/0001-foundational-decisions.md)).

**Connecting a custom domain (P5-WP7).** What serves the domains is behind `DomainProvider` in the `domains` module. The platform's own edge is the production adapter: nothing is registered with anyone.

1. The merchant adds the hostname in the admin and gets the DNS records to create: a TXT record at `_storebuilder.<hostname>` with a secret of that store, and a CNAME to the edge's hostname or, for a domain itself, A and AAAA records with its addresses. The edge's hostname is `DOMAINS_TARGET`, or `STORES_DOMAIN` when that is not set.
2. The worker looks at what is due every minute: every minute in a new domain's first hour, every ten minutes on its first day, then hourly, for 14 days. The TXT record makes the domain `verified`. Only then does it ask the edge for the hostname over TLS, at the edge's own address, which makes the edge get the certificate before the first shopper comes.
3. Caddy makes certificates on demand, and asks the storefront first (`/healthz/certificate?domain=`), which says yes only for a hostname with a store: its free address, or a domain it has proven.
4. With a certificate, the domain can be made primary. The store's other hostnames, the free address too, then redirect to it with 308, path and query kept, and every canonical address, sitemap and email names it. Carts stay with the host they were made on. HTTP leads to HTTPS, and every answer carries HSTS for two years.
5. A verified domain is looked at every day. One whose TXT record stays away for three days is released; one that leads elsewhere for three days stops being primary, and the store is at its free address again. A DNS server that does not answer changes nothing.
6. Removing the domain, or closing the store, releases it at once.

The storefront's instances keep which store is at which host for 30 seconds, and that none is for 10. The worker announces every invalidated tag on a Valkey channel, so a change is seen at once; a lost message costs those seconds.

On a developer's machine and in tests a stand-in (`DOMAIN_PROVIDER=local`) connects names under `.localhost` at once: `www.brand.localhost`. Names that begin with `unproven.`, `mismatched.` or `unrouted.` stay as a merchant would see them with that mistake.

## 6. Delivery pipeline

### 6.1 On every pull request

Install with cache → lint and type check → unit tests → integration tests against real PostgreSQL and Valkey → build → end-to-end smoke tests → security scans (static analysis, dependencies, secrets) → module-boundary and migration lint → API contract diff. Target: under ten minutes.

The steps run as parallel jobs of GitHub Actions, each a required check of `main`, together with the container images and their bill of materials, license checks and workflow lint. The jobs, their local commands and the branch protection are described in [delivery pipeline](../engineering/03-delivery-pipeline.md).

### 6.2 On merge to `main`

1. Build container images, tagged with the commit, with a software bill of materials.
2. Deploy to staging: check the settings, run the migrations, start the release beside the live one, and switch the edge to it once it stays healthy.
3. Run smoke tests and a synthetic purchase in a staging store; switch back by itself when any of it fails.
4. Promote to production — a manual approval until the pipeline has earned trust, automatic afterwards.
5. Production rollout as a canary: a small share of traffic for ten minutes, with automatic rollback if error rate or latency regress, then full rollout.

### 6.3 Database migrations

Schema changes follow **expand → migrate → contract**, so the running version and the next version always work against the same schema, and rolling back the application never needs a schema rollback.

| Step | Example: renaming a column |
| --- | --- |
| Expand | Add the new column; application writes both |
| Migrate | Backfill in batches from a job; application reads the new column |
| Contract | A later release removes the old column |

Operational rules: indexes are created concurrently; constraints are added unvalidated and validated separately; every migration sets a lock timeout; large backfills run as throttled jobs, never inside a migration.

### 6.4 Releases and rollback

- Releases are continuous. Unfinished features are merged behind feature flags, which also serve as kill switches.
- Rollback means redeploying the previous image. Because migrations are backward compatible, this is always safe.
- Every deploy is recorded with commit, author and time, and is visible on dashboards.

## 7. Configuration and secrets

- Configuration is read from the environment at start and validated against a schema; a process with invalid configuration does not start.
- Secrets come from the secret manager at runtime, are scoped per environment and per service, and never appear in images, logs or the repository.
- `.env.example` documents every variable; real `.env` files are git-ignored and used only locally.

## 8. Observability

| Signal | Content | Notes |
| --- | --- | --- |
| **Logs** | Structured JSON with timestamp, level, service, trace and request identifiers, store and actor identifiers, event name | Redacted; no request bodies on authentication and payment routes |
| **Metrics** | Request rate, errors and duration per route; queue depth, age and failures; database and cache saturation; business metrics | Labeled by service and route; per-store breakdowns sampled to control cardinality |
| **Traces** | End-to-end spans across storefront, API, database, queues and providers, using W3C trace context | All errors kept; successful requests sampled |
| **Errors** | Grouped exceptions with release, environment, store and route | Source maps uploaded at build |
| **Real-user monitoring** | Core Web Vitals from storefronts, sampled, first-party | Feeds NFR-PERF-01 and the merchant-facing performance view. Since P3-WP10: one page view in ten by default (`WEB_VITALS_SAMPLE_RATE`), beaconed to the store's own `/web-vitals` and recorded as the storefront's histograms `sb.storefront.web_vitals.duration` and `.layout_shift`, by store, metric, rating and template ([storefront §6.1](05-storefront-and-theme-engine.md)) |
| **Synthetic checks** | Uptime probes from several regions; a scripted purchase in a production test store every five minutes | The earliest warning for checkout problems |

Dashboards: service overview; checkout and payments; storefront performance; queues and events; database; per-store investigation.

How the signals are produced (P0-WP7; package `@sb/telemetry`):

- **Traces.** Every server process starts traces and continues W3C `traceparent` in every environment, and exports them over OTLP/HTTP when `OTEL_EXPORTER_OTLP_ENDPOINT` is set. The API's server span is named by the route template; PostgreSQL, Valkey and outgoing `fetch` calls are instrumented; a job continues the trace of whatever enqueued it. In the storefront, Next.js traces each request, and calls to the API carry the trace on. Processes export every trace by default (`TRACE_SAMPLE_RATIO=1`): the collector keeps every trace with an error and samples the rest.
- **Metrics.** `http.server.request.duration` (rate, errors and duration per route and status) is derived from server spans, so it counts every request whatever the sampling. Queues report `bullmq.queue.jobs` per state, `sb.queue.oldest_waiting_job.age`, and BullMQ's own counts of completed, failed and retried jobs and their durations. The search index's hourly consistency check reports `sb.search.consistency.checks` by `outcome` (`consistent`, `drift`, `pending`) and `sb.search.consistency.drifted_documents`; an alert on `drift` finds an index the events did not keep up (system architecture §11).
- **Checkout and payments** (P4-WP12), none labeled by store: `sb.payments.sessions` counts payments by `provider`, `mode` and the `status` they came to; `sb.payments.provider.calls` by `outcome` (`done`, `refused`, `unavailable`, `throttled`); `sb.checkout.orders` by `provider` and `test`; `sb.checkout.completion.duration` is the time from asking about a payment to its order (NFR-PERF-09); `sb.checkout.oversold_orders` and `sb.checkout.payments_returned` count what should be rare. `sb.payments.without_order` (by `mode`) and `sb.refunds.stuck` are read from the database by every worker that has `SYSTEM_DATABASE_URL`: take the largest, not the sum.
- **Logs.** Every line written for a request or job carries its trace, request, job, store and actor identifiers. Errors are serialized through an allow-list: no query parameters, no row values, no command arguments.
- **Errors.** Unexpected errors are reported to a Sentry-compatible tracker (`ERROR_TRACKING_DSN`) with release `storebuilder@<commit>`, environment, service, route and store, linked to their trace, and with no request or user data. Server stack traces are mapped to the sources in the process (`--enable-source-maps`); source maps are uploaded at build for browser bundles, once those report errors.
- **What never leaves a process.** Query strings, request paths of the API, the parameters of failed queries, and the arguments of Valkey commands.

## 9. Service level objectives and alerts

| Objective | Indicator | Target |
| --- | --- | --- |
| Storefront availability | Successful responses ÷ all responses for storefront routes, measured at the edge | 99.95% monthly |
| Checkout availability | Successful payment-session and completion requests ÷ all | 99.95% monthly |
| Admin and API availability | Non-5xx responses ÷ all | 99.9% monthly |
| Storefront latency | Origin render p95 ≤ 600 ms | 99% of five-minute windows |
| API latency | Admin reads p95 ≤ 300 ms; Storefront API uncached reads p95 ≤ 200 ms | 95% of five-minute windows |
| Event processing | Age of the oldest unpublished outbox event ≤ 10 s | 99% of the time |
| Email timeliness | Transactional email handed to the provider within two minutes of its event | 99% |
| Order integrity | Successful payments without an order after five minutes | Zero |

**Alerting policy:** page on fast error-budget burn (the budget for the month would be gone within about two days) and on any order-integrity violation; open a ticket on slow burn; never page on a cause when a symptom alert already covers it. Every page links to a runbook.

Alerts are Prometheus rules in `infra/alerts/`, each with a test of what it fires on and what it leaves alone. `pnpm alerts:check` runs both with promtool, and refuses an alert whose runbook section does not exist; the pipeline runs it with the workflow checks. The first file, `commerce.yaml` (P4-WP12), covers order integrity, payment providers, checkout success and the time to an order. The second, `platform.yaml` (P0-WP8), covers the server, its services, the queues, the search index and the backups. The third, `slo.yaml` (P7-WP7), turns the objectives above into alerts: it pages when an error budget burns so fast that a month's would be gone in about two days, measured over an hour and five minutes; it opens a ticket on a slow burn, on pages and reads over their time, and on events that wait. Prometheus evaluates all three on staging, and the dashboard "Service levels" shows what is left of each budget. What to do is in [service levels](../operations/service-levels.md).

## 10. Backups and disaster recovery

| Asset | Protection | Recovery |
| --- | --- | --- |
| PostgreSQL | Continuous log archiving for point-in-time recovery (35 days); daily snapshots; copy to a second region | Standby promotion for zone loss; point-in-time restore for corruption |
| Object storage | Versioning; replication to a second region; lifecycle rules for temporary files | Restore previous versions |
| Valkey | Replica and append-only persistence | Failover to replica. Queues are filled again with `pnpm events republish <hours>`, which publishes the outbox's events of the last hours once more — safe because consumers are idempotent. The positions of their streams start again too: an event would otherwise wait for one before it that was lost with the queues |
| Search index | None needed | Rebuilt from PostgreSQL |
| Infrastructure | Defined as code | Re-created from the repository |

- Objectives for loss of the primary database or a zone: RPO ≤ 5 minutes, RTO ≤ 1 hour (NFR-AVAIL-02). Loss of a whole region is recovered from the second-region copies under a documented, annually tested procedure with longer objectives.
- A restore drill runs every quarter; the first one happens before real merchants are onboarded.
- Restoring a single store's data (DAT-004) is a support procedure built on point-in-time restore into a side database, planned for P9.

## 11. Capacity and scaling

| Signal | Response |
| --- | --- |
| Service CPU above 60% for ten minutes | Autoscale replicas |
| Database CPU sustained above 60%, or connections above 70% of the pool | Add a read replica for reports; tune queries and indexes; scale the instance |
| A table approaching 100 million rows | Partition by hash of `store_id` |
| Valkey memory above 70% | Separate instances for queues and for cache |
| Search index above 60% of node memory | Scale the node; later one index cluster per cell |
| Origin render p95 above target while CPU is low | Profile loaders; widen caching |
| Stores above 70% of the cell's tested capacity (NFR-SCAL-01) | Plan the second cell |

Capacity is re-tested before GA and after any change that could move these limits. How: [load baselines](../operations/load-baseline.md).

**What bounds a query.** Each process has a pool of `DATABASE_POOL_MAX` connections and ends a statement, or a transaction that does nothing, after `DATABASE_STATEMENT_TIMEOUT_MS` (a minute). One store holds at most half of a pool; its further requests wait for each other, not in front of other stores' (NFR-SCAL-04). `storebuilder slow-queries` lists where the database's time goes (`pg_stat_statements`), and statements over a second are in its log. The values that the platform passes are in neither; what somebody types into `psql` is in the log as typed.

**Not built, and what would change that** (P7.7.3):

| Left out | Built when |
| --- | --- |
| Autoscaling: staging and the first production are one server run by Docker Compose (ADR-023) | A second server is needed: the CPU signal above on the largest server that is sensible to rent |
| A connection pooler in front of PostgreSQL | The pools of all processes together pass 70% of `max_connections` |
| A read replica for reports | Reports are among the first five of `storebuilder slow-queries`, or the CPU signal above |
| More indexes: a review of the foreign keys without one found only parents that are rarely deleted, or columns that a partial index covers | A statement in `storebuilder slow-queries` that reads far more rows than it answers |

## 12. Runbooks

Each runbook states symptoms, checks, actions and escalation. Required before GA:

Deploy and rollback · failed migration · database failover and point-in-time restore · Valkey loss and outbox re-publication · search rebuild · queue backlog · payment provider outage · email provider outage · custom-domain and certificate problems · traffic spike or denial of service · leaked credential · suspected cross-tenant exposure · store suspension and reinstatement.

Runbooks live in `docs/operations/`. Written so far: [staging server](../operations/staging.md) — set-up, deploy, rollback, failed migration, restore, search rebuild, queues, leaked secrets; [payment anomalies](../operations/payment-anomalies.md); [incidents](../operations/incidents.md) — leaked credential, exposure between stores, compromised account, denial of service; [email delivery](../operations/email-delivery.md); [service levels](../operations/service-levels.md) — a budget that burns, slow answers, events that wait; [dependencies](../operations/dependencies.md) — what to do without the database, Valkey, search, storage, a provider or the worker; [platform operations CLI](../operations/platform-cli.md), which covers store suspension and reinstatement and platform staff access until the platform console (P7).

## 13. Cost management

- Cost is tracked per service and, approximately, per store (requests, storage, email, compute time), so pricing and fair-use limits rest on data.
- The CDN cache-hit ratio is a cost metric as well as a performance metric.
- Budgets and anomaly alerts per environment; non-production environments scale down outside working hours.
- Storage lifecycle rules delete temporary files; image transforms are cached at the edge.

## 14. Operational readiness by milestone

| Milestone | Must be in place |
| --- | --- |
| **M0** — end of P0 | CI pipeline; local environment; structured logs and traces locally |
| **M1 Alpha** — end of P4 | Staging with automated deploys; error tracking; basic dashboards; backups enabled; synthetic purchase in staging |
| **M2 Private beta** — end of P6 | Production environment; SLO dashboards and alerts; business-hours on-call; first restore drill passed; deploy and rollback runbooks |
| **M3 GA** — end of P7 | Round-the-clock on-call; all runbooks; load, soak and fault tests passed; disaster-recovery drill; public status page |
