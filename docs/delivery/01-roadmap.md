# Roadmap

> **Status:** Baseline v1.0 · **Date:** 2026-11-15 · **Related:** [Implementation checklist](02-implementation-checklist.md) · [Functional requirements](../product/02-functional-requirements.md) · [Risk register](03-risk-register.md)

## 1. How to read this roadmap

- The project is delivered in **ten phases** (P0–P9). Each phase ends with something that can be demonstrated and a list of **exit criteria** that can be checked objectively.
- Phases group into **milestones** (M0–M4), each with a **gate**: a short list of conditions that must all be true before the next stage starts.
- Each phase is broken into **work packages** — 82 in total for P0–P8 — which are detailed, task by task, in the [implementation checklist](02-implementation-checklist.md). This document says *what and why*; the checklist says *exactly what to do*.
- Durations are indicative ranges for a reference team (§8). Progress is measured in completed work packages and passed gates, not in elapsed weeks.

## 2. Phases at a glance

| Phase | Name | Outcome | Milestone | Work packages | Indicative duration |
| --- | --- | --- | --- | --- | --- |
| **P0** | Foundations | A running skeleton: repository, local stack, CI, tenant-safe database foundation, tracing | **M0** Skeleton | 8 | 2–3 weeks |
| **P1** | Identity, tenancy and admin shell | Merchants sign up, create stores and invite staff; isolation is proven by tests | | 9 | 4–5 weeks |
| **P2** | Catalog, media and inventory | Merchants build a real catalog and keep stock | | 7 | 4–6 weeks |
| **P3** | Storefront and theme engine | Every store has a fast, themed, searchable storefront on its own address | | 10 | 6–8 weeks |
| **P4** | Cart, checkout, payments and orders | A shopper can buy; a merchant can fulfill and refund | **M1** Alpha | 12 | 8–10 weeks |
| **P5** | Visual builder, content and domains | Merchants design their store visually, publish content, and use their own domain | | 9 | 8–10 weeks |
| **P6** | Customers, marketing and analytics | Merchants grow: segments, promotions, recovery, analytics, a second payment provider | **M2** Private beta | 10 | 6–8 weeks |
| **P7** | Billing, platform operations and launch | The platform charges for itself, is operated safely, and opens to the public | **M3** General availability | 10 | 6–8 weeks |
| **P8** | Extensibility and ecosystem | Public APIs, webhooks, apps, partner themes, marketplace | **M4** Ecosystem | 7 | 8–12 weeks |
| **P9** | Scale and advanced commerce | Markets, B2B, platform payments, AI assistance, cell architecture | Continuous | Epics | Ongoing |

Indicative time to general availability: **44–58 weeks** for the reference team.

## 3. Dependencies between phases

```mermaid
flowchart LR
    P0["P0 Foundations"] --> P1["P1 Identity and tenancy"]
    P1 --> P2["P2 Catalog"]
    P2 --> P3["P3 Storefront and themes"]
    P3 --> P4["P4 Checkout and orders"]
    P3 --> P5["P5 Visual builder"]
    P4 --> P6["P6 Growth tools"]
    P5 --> P6
    P6 --> P7["P7 Billing, operations, launch"]
    P7 --> P8["P8 Ecosystem"]
    P8 --> P9["P9 Scale and advanced commerce"]
```

P4 and P5 both build on P3 and are independent of each other. With one stream of work, do P4 first — a store that can sell is the more valuable milestone. With two streams they can run in parallel.

## 4. Milestones and gates

A gate is passed when every criterion is demonstrated and recorded. Failing a criterion means fixing it or changing it openly in this document — not skipping it.

### M0 — Skeleton (end of P0)

- [ ] A fresh clone reaches a running local stack by following the README, in under 15 minutes.
- [ ] The CI pipeline is green in under ten minutes and blocks a failing test, a lint error and a module-boundary violation.
- [ ] A test proves that a tenant row is invisible without the correct store setting.
- [ ] One request produces a single trace from storefront through API to the database.

### M1 — Alpha: "a store can sell" (end of P4)

- [ ] End-to-end journeys J1 (to store creation), J2, J4, J5, J6 and J7 pass.
- [ ] The mandatory test suites for isolation, money, inventory, checkout, authorization, security corpora, themes and migrations pass ([Testing strategy §5](../engineering/02-testing-strategy.md#5-mandatory-suites)).
- [ ] Demonstrated: NFR-PERF-01 and NFR-PERF-02 as lab budgets on the reference theme, NFR-PERF-09, NFR-PERF-10, NFR-DATA-01 to NFR-DATA-05, NFR-SEC-02; the SAQ A design (NFR-SEC-04) verified on the real checkout.
- [ ] Staging deploys automatically; a synthetic purchase runs there; backups are enabled.
- [ ] An internal store on staging completes test-mode purchases; no open critical or high defects.
- [ ] Decisions D1 and D2 are confirmed (they shape P6).
- [ ] Documentation review: specifications match what was built.

**State on 2026-12-24 (P0-WP8): not passed.**

| Criterion | State |
| --- | --- |
| Journeys J1, J2, J4 to J7 | They run in every pull request (`e2e/tests/`) |
| Mandatory suites | They run in every pull request |
| NFR-PERF-01, -02 | Lab budgets run in every pull request; the CDN half of NFR-PERF-02 needs a CDN |
| NFR-PERF-09 | 1.0 s at p95 at 100 checkouts a minute on the development server, without a gateway's time ([baseline](../operations/load-baseline.md)) |
| NFR-PERF-10 | `caching.spec.ts`; on staging not measured |
| NFR-DATA-01 to -05, NFR-SEC-02 | Money, fault-injection, concurrency and isolation suites |
| NFR-SEC-04 | Reviewed ([security §8](../architecture/07-security-and-compliance.md)) |
| Staging, synthetic purchase, backups | **Open:** built and rehearsed (P0-WP8, 2026-12-24); needs the server and the domains |
| Internal store on staging | **Open:** needs staging (P4.12.6) |
| D1 and D2 | D2 is decided (Zarinpal, then Zibal). D1 is decided for the start (Iran first, 2026-12-25); the admin's languages and the legal review stay open |
| Documentation review | **Open:** each work package updated its specifications; the review as a whole was not done |

### M2 — Private beta: "real merchants run their business" (end of P6)

- [ ] Journeys J3 and J8 pass; usability sessions meet NFR-USAB-01.
- [ ] Three first-party themes pass the theme quality matrix.
- [ ] Two payment providers pass the conformance suite.
- [ ] Analytics figures equal the order ledger; the consent test (NFR-PRIV-03) passes.
- [ ] Production is live with SLO dashboards, alerts, business-hours on-call and one successful restore drill.
- [ ] Interim legal terms and privacy notice are in place for beta merchants.
- [ ] Invited merchants are selling with live payments.

**State on 2026-12-25 (end of P6's packages): not passed.** It follows M1, which is open too.

| Criterion | State |
| --- | --- |
| Journeys J3 and J8 | J3 and J8, the latter with a stand-in for DNS and certificates, run in every pull request; J8 with real ones needs staging (P5-WP7) |
| NFR-USAB-01 | **Open:** needs sessions with merchants (P5-WP9) |
| Four first-party themes | The quality matrix runs in every pull request (P5-WP8, P5-WP10) |
| Two payment providers | Zarinpal and Zibal pass the conformance suite against their own test environments (P6-WP9) |
| Analytics and consent | The reconciliation test and `e2e/tests/tracking.spec.ts` run in every pull request |
| Production, on-call, restore drill | **Open:** needs decision D3 for production |
| Interim legal terms, privacy notice | **Open:** needs legal advice, as does P6.3.4 |
| Merchants with live payments | **Open:** needs the merchants and their gateway accounts |

### M3 — General availability (end of P7)

- [ ] The go-live checklist at the end of the implementation checklist is complete.
- [ ] Journeys J9 and J10 pass.
- [ ] Load, soak and fault tests pass at the design capacity (NFR-SCAL-01, NFR-SCAL-02).
- [ ] SLOs were met for 30 consecutive days during the beta.
- [ ] The penetration test has no open critical or high findings; the accessibility audit is remediated.
- [ ] Privacy tooling, legal documents and the PCI evidence pack are complete.
- [ ] Decisions D4, D5 and D6 are final.

**State on 2026-12-27 (end of P7's packages): not passed.** It follows M1 and M2, which are open too. What only people and servers can add is listed, with who does it, in [go-live](../operations/go-live.md).

| Criterion | State |
| --- | --- |
| Go-live checklist | **Open:** most items need production or a signature |
| Journeys J9 and J10 | `billing.spec.ts` and `console.spec.ts` run in every pull request; late payment, suspension and coming back in `store-lifecycle.int.test.ts`, with dates moved back |
| Load, soak and fault tests | Fault tests run in every pull request. **Open:** the design capacity was not reached on the one small machine measured ([capacity report](../operations/load-baseline.md#capacity-report)) |
| SLOs for 30 days | **Open:** measured and alerted on; needs the beta |
| Penetration test, accessibility audit | **Open:** need people from outside |
| Privacy tooling, legal documents, PCI evidence | The tooling and the evidence exist; **open:** counsel has not read the documents |
| Decisions D4, D5, D6 | D6 is final. **Open:** the prices of D5 are placeholders; D4 needs the domains |

### M4 — Ecosystem (end of P8)

- [ ] A third party has built a working integration using only public documentation.
- [ ] Webhooks, API tokens and OAuth apps are in production use.
- [ ] At least one partner-built theme and one app are installed by real merchants.
- [ ] The API deprecation policy (NFR-MAIN-03) is in force.

## 5. Phase details

### P0 — Foundations

**Objective.** Make the first feature cheap and safe to build: a repository where quality, tenant isolation and observability are already enforced.

| Work package | Delivers |
| --- | --- |
| P0-WP1 Repository and tooling | Workspace, strict TypeScript, linting, hooks, pinned stack, core primitives |
| P0-WP2 Local infrastructure | All backing services in containers, bootstrap, typed configuration |
| P0-WP3 API skeleton | NestJS app, contract layer, OpenAPI, error model, worker |
| P0-WP4 Database foundation | Roles, row-level-security helpers, tenant transaction, outbox, migration lint, test harness |
| P0-WP5 Front-end skeletons | Design-system base, i18n, typed client, admin and storefront shells, end-to-end harness |
| P0-WP6 Continuous integration and quality gates | Pull-request pipeline, security scans, coverage floors, images |
| P0-WP7 Observability baseline | Traces, metrics, correlated logs, error tracking |
| P0-WP8 Staging environment and delivery pipeline | Infrastructure as code, automated deploys, rollback |

**Exit criteria:** the M0 gate. P0-WP8 may be finished later, but before the M1 gate.
**Deferred:** every product feature.
**Main risks:** R-11 (new major versions), R-18 (over-investing in foundations — time-box the phase).

### P1 — Identity, tenancy and admin shell

**Objective.** Establish who can do what, in which store — and prove that stores cannot reach each other — before any commerce data exists.

| Work package | Delivers |
| --- | --- |
| P1-WP1 Identity core | Sign-up, verification, sessions, password reset, abuse controls |
| P1-WP2 Organizations and stores | Store creation, provisioning pipeline, lifecycle states, platform domain |
| P1-WP3 Tenant context and isolation | Tenant interceptor, bound repositories, the isolation suite |
| P1-WP4 Roles, permissions and staff | Permission catalog, default-deny routes, invitations |
| P1-WP5 Audit log and event infrastructure | Audit trail, outbox relay, idempotent consumers |
| P1-WP6 API platform concerns | Rate limits, request-forgery protection, idempotency, lists, concurrency, contract tests |
| P1-WP7 Entitlements and feature flags | Plan vocabulary, entitlement checks, flags |
| P1-WP8 Admin shell and onboarding | Authentication screens, store wizard, navigation, shared UI patterns, first settings |
| P1-WP9 Platform operations CLI | Minimal back-office operations, demo seed |

**Exit criteria:**

- A new user signs up, verifies their email, creates a store, and invites a staff member whose restricted role limits what they see (J1 to the admin home, J7).
- The isolation suite covers every tenant route and fails the build when a route is not covered.
- Events are delivered exactly once per consumer across crash and retry tests.
- Every admin route declares a permission; the role matrix test passes.

**Deferred:** MFA, external sign-in, audit-log viewer, billing (P7); the platform console (P7).
**Main risks:** R-02 (isolation), R-16 (conventions set here shape everything).

### P2 — Catalog, media and inventory

**Objective.** Give merchants a complete, trustworthy catalog: products with variants, images, collections and stock that never goes wrong under concurrency.

| Work package | Delivers |
| --- | --- |
| P2-WP1 Media service | Direct uploads, validation, signed image transforms, media library API |
| P2-WP2 Product core | Products, options, variants, validation, list API, events |
| P2-WP3 Inventory | Levels, atomic adjustments, ledger, policies |
| P2-WP4 Collections | Manual and automated collections |
| P2-WP5 Search indexing | Search port, product documents, event-driven indexer |
| P2-WP6 Admin catalog screens | Product list and editor, collections, inventory, media library |
| P2-WP7 Import and export | Background jobs, product and inventory CSV, hardened URL fetcher |

**Exit criteria:**

- J2 passes: a product with twelve variants and five images is created through the admin.
- Concurrency tests prove stock never goes negative for "stop selling" variants and that the ledger equals the level.
- 1,000 products import in under two minutes, and re-importing creates no duplicates.
- Catalog changes reach the search index within five seconds; cross-store search returns nothing.
- Upload and request-forgery security corpora pass.

**Deferred:** metafields, reviews, scheduling (P6); multi-location (P9).
**Main risks:** R-13 (schema choices that are hard to change), R-06 (bulk jobs as noisy neighbors).

### P3 — Storefront and theme engine

**Objective.** Turn the catalog into a storefront that is fast by construction, and establish the theme model the visual builder will edit.

| Work package | Delivers |
| --- | --- |
| P3-WP1 Theme SDK and document model | Section and setting definitions, template schema, validation |
| P3-WP2 Theme persistence and provisioning | Theme catalog, instances, templates, default theme on new stores |
| P3-WP3 Storefront API: reading | Store resolution, catalog and theme endpoints, cache semantics |
| P3-WP4 Storefront runtime | Host resolution, template renderer, store states, draft mode |
| P3-WP5 Reference theme | A complete, accessible, right-to-left-ready theme |
| P3-WP6 Navigation and theme settings in the admin | Menus, schema-driven settings form, publish |
| P3-WP7 Storefront search and filtering | Facets, sorting, search, predictive search |
| P3-WP8 SEO and media performance | Metadata, structured data, sitemap, image and font delivery |
| P3-WP9 Caching and invalidation | Shared cache, tags, event-driven invalidation, CDN policy |
| P3-WP10 Storefront quality gates | Performance, accessibility and visual budgets in CI |

**Exit criteria:**

- Each seeded store renders its own theme and catalog at its own address; an unknown host shows the platform 404.
- Lab budgets for NFR-PERF-01, NFR-PERF-02 and NFR-PERF-06 are enforced in CI on the reference theme.
- A product change in the admin is visible on the storefront within five seconds (NFR-PERF-10); two stores never share a cache entry.
- Automated accessibility checks pass on every template, in both text directions.
- Structured data validates; Lighthouse SEO is at least 95.

**Deferred:** the visual editor, pages, blog, redirects, custom domains (P5); cart and checkout (P4).
**Main risks:** R-05 (performance), R-11 (storefront framework APIs), R-04 (the theme model must fit the editor).

### P4 — Cart, checkout, payments and orders

**Objective.** Complete the commercial loop with the correctness the business depends on: exact money, no double orders, no overselling.

| Work package | Delivers |
| --- | --- |
| P4-WP1 Money and totals engine | The single source of truth for every amount |
| P4-WP2 Cart | Cart API, storefront cart, live recalculation |
| P4-WP3 Customers and shopper accounts | Customer records, consent, one-time-code sign-in, account pages |
| P4-WP4 Shipping and tax configuration | Zones, rates, tax tables, localized addresses |
| P4-WP5 Discount codes | Codes with conditions and strict usage limits |
| P4-WP6 Payments core | Provider port, encrypted credentials, reference provider, manual methods, notifications |
| P4-WP7 Checkout | Checkout flow, idempotent completion, stock reservation, order status page |
| P4-WP8 Orders | Order snapshots, numbering, status model, admin screens |
| P4-WP9 Fulfillment and refunds | Shipments with tracking, refunds with restock |
| P4-WP10 Notifications | Transactional emails with branding and delivery log |
| P4-WP11 Policies and launch readiness | Policy pages, test mode, readiness checks |
| P4-WP12 Commerce hardening and the Alpha gate | Load and fault tests, reconciliation, alerts, dogfooding |

**Exit criteria:** the M1 gate.
**Deferred:** automatic discounts, abandoned-checkout recovery, draft orders, invoices, manual capture, the second provider (P6); automated tax and carrier rates (P9).
**Main risks:** R-03 (order and payment integrity), R-07 (market fit of the payment provider — decision D2: Zarinpal, 2026-12-22).

### P5 — Visual builder, content and domains

**Objective.** Deliver the product's defining experience: a merchant designs and publishes their store without code, on their own domain.

| Work package | Delivers |
| --- | --- |
| P5-WP1 Editor foundation | Editor shell, working copies, preview bridge |
| P5-WP2 Structure editing | Add, remove, reorder sections and blocks, by pointer and keyboard |
| P5-WP3 Inspector and inputs | Every setting input, instant preview |
| P5-WP4 Editing lifecycle | Undo, autosave, publish, revisions, theme library, preview links |
| P5-WP5 Global styles, presets and custom code | Style system, presets, sandboxed custom code |
| P5-WP6 Content management | Pages, blog, alternate templates, redirects, forms |
| P5-WP7 Custom domains | Domain connection with automatic certificates |
| P5-WP8 Theme and section library | More sections, two more themes, theme quality matrix |
| P5-WP9 Onboarding and launch | Setup guide, password page, launch, usability testing |
| P5-WP10 Boutique theme | A theme for women's clothing: size guide, quick add, wish list, looks |
| P5-WP12 Admin design | A new look for the admin: shell, search, light and dark, lists, settings |

**Exit criteria:**

- J3 passes, including by keyboard only; editor timings meet NFR-PERF-08.
- First-time merchants reach a published store in a median of 30 minutes or less (NFR-USAB-01).
- A real test domain is connected on staging and served with a valid certificate (J8); takeover attempts are refused.
- Three themes pass the quality matrix.
- Tests prove custom code cannot reach cookies, the page or checkout.

**Deferred:** theme updates across major versions, partner themes (P8); AI-generated designs (P9).
**Main risks:** R-04 (editor complexity and usability), R-08 (edge provider for domains).

### P6 — Customers, marketing and analytics

**Objective.** Give merchants the tools to grow and to see how they are doing, and widen payment coverage for the launch market.

| Work package | Delivers |
| --- | --- |
| P6-WP1 Customers and segments | Notes, tags, segments, import and export, subscribers |
| P6-WP2 Discounts, second iteration | Automatic discounts, buy X get Y, combinations, report |
| P6-WP3 Abandoned checkout recovery | Detection, recovery emails, attribution |
| P6-WP4 Analytics | First-party events, rollups, dashboard, reports |
| P6-WP5 Tracking, consent and channels | Consent manager, pixels, attribution, product feeds |
| P6-WP6 Notification customization | Editable templates, branding, staff preferences |
| P6-WP7 Order operations | Invoices, exports, draft orders, pickup and delivery, manual capture |
| P6-WP8 Catalog enrichment | Metafields, reviews, low-stock alerts, scheduling |
| P6-WP9 Second payment provider and adapter kit | Market-specific provider, redirect flows, conformance kit |
| P6-WP10 Migration tooling | Guided import from other platforms |

**Exit criteria:** the M2 gate.
**Deferred:** email campaigns, gift cards, SMS (P9).
**Main risks:** R-12 (consent and marketing law), R-07 (provider choice), R-01 (this phase attracts extra scope).

### P7 — Billing, platform operations and launch

**Objective.** Make the platform a business that can be run responsibly in public: it bills, it is supportable, it is hardened, and it complies.

| Work package | Delivers |
| --- | --- |
| P7-WP1 Plans and entitlements | Plan catalog, enforcement everywhere, usage meters |
| P7-WP2 Subscription billing | Trials, subscriptions, proration, invoices |
| P7-WP3 Dunning and store lifecycle | Failed-payment handling, suspension, closure |
| P7-WP4 Platform console | Staff back office, impersonation, abuse queue, metrics |
| P7-WP5 Account security | MFA, external sign-in, security settings, audit-log viewer |
| P7-WP6 Privacy and compliance | Export and erasure, retention, legal documents, accessibility audit |
| P7-WP7 Reliability and performance hardening | Capacity tests, drills, SLOs, on-call, runbooks |
| P7-WP8 Security hardening and trust & safety | Penetration test, abuse controls, email deliverability |
| P7-WP9 Marketing site, help center and language packs | Public site, documentation, launch languages |
| P7-WP10 General availability | Go-live checklist, staged rollout, launch watch |

**Exit criteria:** the M3 gate.
**Deferred:** usage-based billing and transaction fees (P9).
**Main risks:** R-12 (compliance), R-10 (abuse once sign-up is public), R-15 (cost at real scale).

### P8 — Extensibility and ecosystem

**Objective.** Open the platform so that others extend it: integrations, apps, themes.

| Work package | Delivers |
| --- | --- |
| P8-WP1 Public API program | Tokens, developer portal, SDKs, deprecation mechanics |
| P8-WP2 Webhooks | Subscriptions, signed deliveries, logs, replay |
| P8-WP3 Apps platform | OAuth apps, embedded apps, partner accounts |
| P8-WP4 Theme SDK, CLI and theme updates | Partner theme tooling, theme version migrations |
| P8-WP5 Marketplace | Listings, review workflow |
| P8-WP6 Storefront extensibility and headless kit | App blocks, consented scripts, headless starter |
| P8-WP7 Advanced admin | Custom roles, passkeys, unique codes, risk and disputes |

**Exit criteria:** the M4 gate.
**Main risks:** R-09 (third-party code), R-01.

### P9 — Scale and advanced commerce

Not planned as work packages yet. Each epic is specified, estimated and sequenced after GA, using real usage data. Every v1 "could" requirement assigned to P9 belongs to one of them.

| Epic | Scope | Requirements |
| --- | --- | --- |
| **E1 Markets** | Multi-language content and locale addresses, multi-currency price lists, alternative calendars | SFR-013, SFR-014, I18N-004 |
| **E2 Fulfillment network** | Multi-location inventory, carrier rates and labels, shipping profiles, returns, order editing | INV-007, FUL-005, ORD-009 |
| **E3 Tax automation** | Tax providers, cross-border VAT schemes, exempt customers | TAX-004 |
| **E4 B2B** | Companies, price lists, payment terms | CUS-007 |
| **E5 Platform payments and monetization** | Integrated payments, transaction fees, usage-based billing, coupons | PAY-011, BIL-007 |
| **E6 New product types** | Digital products, bundles, subscriptions, gift cards | CAT-013, DSC-008 |
| **E7 Engagement** | SMS and push, campaigns and automations, wishlists, post-purchase offers, live view | NTF-005, MKT-004, SFR-015, CHK-012, ANL-004 |
| **E8 AI assistance** | Store and content generation, catalog and support assistance | THM-017 |
| **E9 Platform scale** | Cell architecture, hosted video, domain resale, per-store restore, columnar analytics | MED-005, DOM-005, DAT-004 |

## 6. Cross-cutting tracks

Work that belongs to no single phase but is expected in every one.

| Track | P0–P1 | P2–P3 | P4 | P5–P6 | P7 |
| --- | --- | --- | --- | --- | --- |
| **Security** | Scans in CI; isolation suite; authentication controls | Upload and request-forgery corpora; content-security policy; draft-mode protection | Payment-path review; credential encryption | Custom-code sandbox; domain safeguards; consent | Penetration test; hardening; trust & safety |
| **Performance** | Budgets defined | Query plans on the large store; storefront budgets; cache | Checkout load baseline | Editor timings; dashboard latency | Capacity, soak and fault tests |
| **Accessibility** | Lint rules; shared patterns | Catalog screens; theme conformance | Checkout conformance | Editor by keyboard | Manual audit and remediation |
| **Localization** | Catalogs; right-to-left switch; admin externalized | Theme translations and direction | Address formats; localized emails | Templates per language | Launch language packs |
| **Observability** | Tracing; audit trail | Cache and index metrics | Business metrics; reconciliation | Analytics pipeline | SLOs; on-call; status page |
| **Documentation** | Baseline; per-change updates | Per-change updates | Gate review | Gate review | Help center; public documentation |

## 7. Decisions on the critical path

From [Product vision §11](../product/01-product-vision-and-scope.md#11-assumptions-and-open-decisions).

| Decision | Blocks | Latest responsible moment |
| --- | --- | --- |
| D7 Source control and CI | P0-WP6 | Start of P0 |
| D3 Hosting and data residency | P0-WP8 | Decided for staging 2026-12-24: one Linux server ([ADR-023](../adr/0023-staging-on-one-linux-server.md)). For production: before M2 |
| D4 Brand and domains | P0-WP8, P3-WP9, P5-WP7, P7-WP9 | Decided for staging 2026-12-24: two registered domains, names open. Final before P5-WP7 |
| D2 Launch payment gateway | P4-WP6 | Decided 2026-12-22: Zarinpal ([ADR-021](../adr/0021-zarinpal-reference-gateway.md)); second gateway 2026-12-25: Zibal ([ADR-024](../adr/0024-zibal-second-gateway.md)) |
| D8 Email provider | P4-WP10 | Decided 2026-12-23: any SMTP relay (ADR-022) |
| D1 Launch market and languages | P7-WP9; legal review | Launch market decided 2026-12-25: Iran first. Languages decided 2026-12-26: English and Persian |
| D5 Pricing and plans · D6 Commercial model | P7-WP1, P7-WP2 | Decided 2026-12-26: four plans at placeholder prices in rials, the final prices before M3; an invoice per period paid through the platform's own Zarinpal merchant |

## 8. Estimation assumptions

- **Reference team:** four to five engineers covering backend, front end and infrastructure, with part-time product and design. Durations are elapsed weeks for that team and include testing and documentation.
- **They are ranges, not commitments.** After P1, re-estimate the rest from the measured rate of completed work packages.
- **AI-assisted implementation** changes who types, not what must be true: throughput is bounded by how fast work can be reviewed, verified and integrated. The gates do not move.
- **Not included:** recruiting, legal and commercial work, content production, and waiting time for external reviews (penetration test, Public Suffix List, provider onboarding) — start those early.

## 9. Changing the roadmap

1. Propose the change with its reason and its effect on gates.
2. Update, in one change: this roadmap, the phase column of affected requirements, and the `Covers:` and `Depends on:` lines of affected work packages.
3. Record an ADR if the change is architectural.
4. Add a line to the change log.

| Date | Change | Reason |
| --- | --- | --- |
| 2026-11-15 | Baseline v1.0 | Initial plan |
