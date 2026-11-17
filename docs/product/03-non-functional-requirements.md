# Non-Functional Requirements

> **Status:** Baseline v1.0 · **Date:** 2026-11-15 · **Related:** [Functional requirements](02-functional-requirements.md) · [System architecture](../architecture/01-system-architecture.md) · [Testing strategy](../engineering/02-testing-strategy.md)

These are the measurable qualities the system must have. Each has a target and a way to verify it; a requirement without a verification method is not accepted. Targets apply to production unless stated otherwise. "p95" means the 95th percentile over a rolling 28-day window.

## 1. Performance

| ID | Quality | Target | Verified by |
| --- | --- | --- | --- |
| NFR-PERF-01 | Storefront Core Web Vitals — reference theme, mobile, 75th percentile of field data | LCP ≤ 2.5 s · INP ≤ 200 ms · CLS ≤ 0.1 | Lab budgets in CI (Lighthouse); real-user monitoring from beta onward |
| NFR-PERF-02 | Storefront time to first byte | ≤ 100 ms p95 on a CDN hit · ≤ 600 ms p95 when rendered at origin | Synthetic checks; load tests |
| NFR-PERF-03 | Storefront API latency at origin | Cached reads ≤ 50 ms p95 · uncached reads ≤ 200 ms p95 · cart mutations ≤ 300 ms p95 | Tracing; load tests |
| NFR-PERF-04 | Admin API latency | Reads ≤ 300 ms p95 · writes ≤ 600 ms p95. Bulk operations are asynchronous | Tracing |
| NFR-PERF-05 | Admin app | Initial load LCP ≤ 2.5 s on broadband · in-app navigation ≤ 300 ms perceived · initial JavaScript ≤ 300 KB gzip | Lighthouse CI; bundle budget |
| NFR-PERF-06 | Theme weight — reference theme, product page | First-load JavaScript ≤ 170 KB gzip, excluding merchant-added pixels | Bundle budget in CI |
| NFR-PERF-07 | Storefront search | Instant-search response ≤ 100 ms p95 at origin | Load tests |
| NFR-PERF-08 | Visual editor responsiveness | Client-patchable settings reflected ≤ 150 ms · server-rendered changes ≤ 800 ms p95 | Automated timing test (P5) |
| NFR-PERF-09 | Order placement | From "pay" to confirmation ≤ 3 s p95, excluding provider authentication challenges | Tracing; end-to-end timing |
| NFR-PERF-10 | Change propagation | A published product, content or theme change is visible on the storefront within 5 s p95 and never later than 60 s | Automated test; cache metrics |

## 2. Scalability

| ID | Quality | Target | Verified by |
| --- | --- | --- | --- |
| NFR-SCAL-01 | Design capacity of one cell in v1 | 10,000 active stores · 5 million variants · 100,000 orders per day · bursts of 100 orders/s · 2,000 storefront requests/s at origin behind the CDN | Load and soak tests before GA (P7-WP7) |
| NFR-SCAL-02 | Single-store flash sale | One store sustains 500 checkouts per minute with no overselling and at most a 10% change in p95 latency for other stores | Load test |
| NFR-SCAL-03 | Horizontal scaling | Every application service is stateless and scales by adding instances. No in-process session or cache is needed for correctness | Architecture review; instance-kill test |
| NFR-SCAL-04 | Tenant fairness | Per-store limits on API rate, job concurrency and bulk operations prevent any store from exhausting shared capacity | Noisy-neighbor test |
| NFR-SCAL-05 | Growth path | Beyond one cell, stores are distributed across cells without changing application code paths or public identifiers | Design review ([ADR-002](../adr/0001-foundational-decisions.md)) |
| NFR-SCAL-06 | Documented limits | Fair-use limits are published, enforced in validation, and raised by configuration rather than code (table below) | Validation tests |

**Initial per-store limits** (configurable; plan entitlements may set lower values):

| Resource | Limit | Resource | Limit |
| --- | --- | --- | --- |
| Products | 100,000 | Sections per template | 25 |
| Options per product | 3 | Blocks per section | 50 |
| Variants per product | 100 | Menu depth / items per menu | 3 / 200 |
| Images per product | 50 | Lines per cart | 100 |
| Image file size | 20 MB | Discount codes per cart (v1) | 1 |
| Rows per CSV import | 50,000 | API page size (default / max) | 25 / 100 |

## 3. Availability and resilience

| ID | Quality | Target | Verified by |
| --- | --- | --- | --- |
| NFR-AVAIL-01 | Availability objectives, monthly | Storefront and checkout 99.95% · admin and APIs 99.9% | SLO dashboards and error budgets |
| NFR-AVAIL-02 | Recovery objectives | RPO ≤ 5 min · RTO ≤ 1 h for loss of the primary database or an availability zone | Restore drill every quarter |
| NFR-AVAIL-03 | Graceful degradation | Storefronts keep serving cached pages when the API, search or queues are degraded. Checkout does not depend on search, analytics or email being available | Fault-injection tests |
| NFR-AVAIL-04 | Zero-downtime change | Deployments and schema migrations cause no downtime and can be rolled back | Deployment pipeline; migration policy |
| NFR-AVAIL-05 | Dependency isolation | Every external call has a timeout, bounded retries with backoff, and a circuit breaker. A failing provider cannot exhaust request capacity | Fault-injection tests |

## 4. Security

| ID | Quality | Target | Verified by |
| --- | --- | --- | --- |
| NFR-SEC-01 | Application security baseline | OWASP ASVS Level 2 for the admin, storefront, checkout and APIs | Security review checklist per phase; penetration test |
| NFR-SEC-02 | Tenant isolation | Enforced by two independent layers — application scoping and database row-level security — and proven by an automated suite on every build | Isolation test suite |
| NFR-SEC-03 | Encryption | TLS 1.2 or later for all traffic, with HSTS. Encryption at rest for databases, object storage and backups. Merchant provider credentials envelope-encrypted with a managed key service | Configuration scans; review |
| NFR-SEC-04 | Card data | Platform systems never store, process or transmit cardholder data. Eligibility for PCI DSS SAQ A is maintained | Architecture review; evidence pack |
| NFR-SEC-05 | Credentials | Passwords hashed with Argon2id and checked against known-breached passwords. MFA available to all merchants and mandatory for platform staff | Tests; configuration |
| NFR-SEC-06 | Security testing | Static analysis, dependency scanning and secret scanning on every change. Dynamic scan before each milestone. Independent penetration test before GA and annually | CI; reports |
| NFR-SEC-07 | Auditability | The audit log is append-only, retained for at least 12 months, and covers authentication events, permission changes, data exports, payment-setting changes and every platform-staff action | Tests; retention job |
| NFR-SEC-08 | Vulnerability response | Critical: fixed or mitigated within 48 h · high: 7 days · medium: 30 days | Tracking |
| NFR-SEC-09 | Untrusted content | Merchant- and shopper-supplied content (rich text, custom code, uploads, URLs) cannot execute in a privileged context or reach internal networks | Security tests (XSS and SSRF corpora) |

## 5. Privacy and compliance

| ID | Quality | Target | Verified by |
| --- | --- | --- | --- |
| NFR-PRIV-01 | Data-protection roles and rights | The platform is processor for shopper data and controller for merchant account data. Access, export and erasure requests are fulfilled within 30 days. Sub-processors and a data-processing agreement are published | Legal review; request-handling tests |
| NFR-PRIV-02 | Data minimization | Personal-data fields are classified in the schema. Logs, traces and analytics contain no secrets and no personal data beyond pseudonymous identifiers | Redaction tests |
| NFR-PRIV-03 | Consent | Where the law requires it, non-essential cookies and trackers are not set before consent. Consent is recorded | Automated consent test |
| NFR-PRIV-04 | Retention | Every data category has a retention period that is enforced automatically | Retention-job tests |

## 6. Accessibility

| ID | Quality | Target | Verified by |
| --- | --- | --- | --- |
| NFR-A11Y-01 | Conformance | WCAG 2.2 Level AA for the admin, the checkout and first-party themes | Automated axe checks in CI; manual audit before GA |
| NFR-A11Y-02 | Editor accessibility | Every editor operation, including reordering, can be done with the keyboard and is announced to assistive technology | Keyboard-only end-to-end test |

## 7. Internationalization

| ID | Quality | Target | Verified by |
| --- | --- | --- | --- |
| NFR-I18N-01 | Localizability | No user-facing string is hard-coded. Messages use ICU format; formatting uses `Intl`; UTF-8 throughout | Lint rule; pseudo-locale test |
| NFR-I18N-02 | Bidirectional layout | All first-party UI uses logical CSS properties and renders correctly in right-to-left | Visual regression in a right-to-left locale |
| NFR-I18N-03 | Time zones | Timestamps are stored in UTC. Reports, schedules and displays use the store's time zone | Tests |

## 8. Observability

| ID | Quality | Target | Verified by |
| --- | --- | --- | --- |
| NFR-OBS-01 | Traceability | Every request and job carries trace, request, store and actor identifiers through logs, metrics and traces | Tests; dashboards |
| NFR-OBS-02 | Service health | Rate, error and duration metrics per endpoint and queue. SLO burn-rate alerts page the on-call engineer | Dashboards; alert tests |
| NFR-OBS-03 | Business health | Checkout success rate, payment failure rate per provider, order-creation latency and email delivery rate are monitored, with anomaly alerts | Dashboards |

## 9. Maintainability

| ID | Quality | Target | Verified by |
| --- | --- | --- | --- |
| NFR-MAIN-01 | Quality gates | Nothing merges without passing type check, lint, tests, coverage thresholds, module-boundary rules and security scans | CI |
| NFR-MAIN-02 | Test coverage | At least 80% line coverage for backend modules. At least 95% branch coverage for money, tax, discount and inventory logic | CI thresholds |
| NFR-MAIN-03 | API stability | No breaking change within an API major version. After P8, deprecated public behavior is kept for at least 12 months | Contract tests; changelog |
| NFR-MAIN-04 | Living documentation | OpenAPI is generated from contracts on every build. Architecture changes carry an ADR | CI; review |

## 10. Data integrity

| ID | Quality | Target | Verified by |
| --- | --- | --- | --- |
| NFR-DATA-01 | Money | Amounts are integers in minor units with a currency. No floating-point arithmetic in prices, taxes, discounts or totals. Rounding rules are documented and tested | Unit and property tests |
| NFR-DATA-02 | Exactly-once orders | Payment and order operations are idempotent. One successful payment yields exactly one order | Fault-injection tests |
| NFR-DATA-03 | Inventory | Available stock of a "stop selling" variant never goes below zero under concurrency. The stock ledger always sums to the current level | Concurrency and property tests |
| NFR-DATA-04 | Durable facts | Orders, transactions, inventory movements and audit entries are append-only or versioned. Nothing financial is hard-deleted within its retention period | Review; tests |
| NFR-DATA-05 | Events | Every committed state change publishes its domain events exactly once to the outbox. Consumers are idempotent | Crash-recovery tests |

## 11. Compatibility

| ID | Quality | Target | Verified by |
| --- | --- | --- | --- |
| NFR-COMP-01 | Browsers | Latest two versions of Chrome, Edge, Firefox and Safari on desktop; Safari on iOS and Chrome on Android, current and previous major version | Cross-browser end-to-end tests |
| NFR-COMP-02 | Progressive enhancement | Storefront content and navigation are readable without JavaScript. Purchasing requires JavaScript | Manual test |
| NFR-COMP-03 | Devices | Storefront usable from 320 px width. Admin fully usable from 768 px, and usable for key tasks (orders, products) on phones | Responsive tests |

## 12. Search-engine readiness and usability

| ID | Quality | Target | Verified by |
| --- | --- | --- | --- |
| NFR-SEO-01 | Indexability | All indexable pages are server-rendered with valid structured data. Lighthouse SEO score ≥ 95 on the reference theme | CI |
| NFR-USAB-01 | Onboarding speed | Median time to first product ≤ 10 min and to a published store ≤ 30 min for first-time merchants | Moderated usability tests (n ≥ 5) in P5 and before GA |
| NFR-USAB-02 | Error prevention | Destructive actions require confirmation and, where feasible, can be undone. Forms preserve input on error | UX review |

## How these targets are used

- **Design:** the architecture documents name the mechanism that meets each target.
- **Build:** budgets that can be automated (bundle size, Lighthouse, coverage, isolation) are CI gates from the phase in which the feature first ships.
- **Gate:** each milestone in the [roadmap](../delivery/01-roadmap.md) lists the NFRs that must be demonstrated to pass.
- **Operate:** availability and latency targets become SLOs with error budgets ([Infrastructure & operations](../architecture/08-infrastructure-and-operations.md)).
- **Change:** a target is changed only by editing this document with a reason; it is never silently missed.
