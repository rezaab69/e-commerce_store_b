# Testing Strategy

> **Status:** Baseline v1.0 · **Date:** 2026-11-15 · **Related:** [Engineering standards](01-engineering-standards.md) · [Non-functional requirements](../product/03-non-functional-requirements.md) · [Commerce flows](../architecture/06-commerce-flows.md)

## 1. Goals

1. **Catch what would hurt most, first:** cross-tenant access, wrong money, lost or duplicated orders, oversold stock.
2. **Fast feedback:** most defects are caught by tests that run in seconds on every change.
3. **Tests describe behavior,** not implementation, so refactoring does not break them.
4. **Deterministic:** no dependence on wall-clock time, random values, execution order or shared state.
5. **Every requirement with a target has an automated check** wherever automation is possible.

## 2. Test levels

| Level | Verifies | Tools | Runs |
| --- | --- | --- | --- |
| **Unit** | Domain logic, pure functions, use cases with in-memory ports | Vitest, fast-check | Every change; seconds |
| **Integration** | A module through its real boundaries: HTTP, PostgreSQL with row-level security, Valkey, queues | Vitest, Testcontainers | Every change; a few minutes |
| **Contract** | Responses match the contracts; no breaking API change | Generated OpenAPI diff (`pnpm api:diff`, oasdiff); every response an API integration test receives is checked against its route's contract (`checkResponse` of `@sb/contracts`, through `apps/api/test/contract-check.ts`): a declared status with a body that matches its schema exactly, or a problem the request pipeline may answer (`pipelineStatusesOf`), and the `ETag` of a versioned resource | Every change |
| **Component** | UI components and screens with mocked API | Vitest with a browser-like environment, MSW | Every change |
| **End-to-end** | Journeys across admin, API, worker and storefront | Playwright | Smoke set on every change; full set on `main` and nightly |
| **Accessibility** | WCAG rules on real pages | axe via Playwright; manual audit before GA | With end-to-end tests |
| **Visual regression** | Theme sections and key screens, left-to-right and right-to-left | Playwright screenshots | On `main` and for theme changes |
| **Performance budgets** | Bundle size, Lighthouse scores | Lighthouse CI, bundle analysis | Every change touching front ends |
| **Load, soak, fault** | Capacity, stability over time, behavior under failure | k6, fault injection | Before each milestone; on demand |
| **Security** | Dependencies, secrets, code patterns, running application | Scanners in CI; dynamic scan; penetration test | Every change; before milestones; before GA |

## 3. What is tested where

| Subject | Unit | Integration | End-to-end |
| --- | --- | --- | --- |
| Money, totals, tax, discounts | Exhaustive examples and properties | Cart and order totals through the API | One purchase per pricing scenario family |
| Inventory | Invariants as properties | Concurrency against real PostgreSQL | Last-unit purchase |
| Authentication and sessions | Token and policy logic | Full flows, abuse cases | Sign-up to sign-in journey |
| Authorization | Permission resolution | Role × endpoint matrix | Restricted staff navigation |
| Tenant isolation | — | The isolation suite (§5.1) | Two-store smoke check |
| Repositories and SQL | — | Against real PostgreSQL with row-level security active | — |
| Events and jobs | Handler logic; delivery decisions; the relay loop | Outbox to consumer, including crash and retry (`runtime/events/events.int.test.ts`) | Email arrives after an order |
| Audit log | Entry columns; use cases record their entries | Every audited route leaves its entry (`audit.int.test.ts`) | — |
| Payment adapters | Mapping logic | Conformance suite against sandbox and fake provider | Card, 3-D Secure, decline, manual methods |
| Theme SDK and templates | Schema inference, validation, defaults, migration | — | Theme playground visual and accessibility checks |
| Admin screens | Component behavior and validation | — | Key journeys only |
| Storefront rendering | Section components | — | Page render, cache invalidation, right-to-left |

Guideline: push a test to the lowest level that can prove the behavior. End-to-end tests cover journeys, not rules.

## 4. Coverage targets

| Code | Target |
| --- | --- |
| `packages/pricing`, money in `packages/core`, inventory and discount domain logic | ≥ 95% branch coverage |
| Other backend domain and application code | ≥ 80% line coverage |
| `packages/theme-sdk`, `packages/contracts` | ≥ 90% line coverage |
| Front-end logic (hooks, state, validation) | ≥ 70% line coverage; presentation is covered by end-to-end and visual tests |

Coverage is a floor that CI enforces per package, not a goal in itself. A change that lowers coverage below its floor does not merge.

## 5. Mandatory suites

These suites protect the properties the business cannot afford to lose. They are created in the phase shown and run on every change from then on. Removing or weakening one requires an ADR.

### 5.1 Tenant isolation — from P1

- **Fixture:** two stores in different organizations, each with a full set of resources and staff.
- **Generated cases:** for every route under `/admin/v1/stores/{storeId}` and every Storefront API route, discovered from the contracts, an actor of store B attempts to read, list, update and delete store A's resources — by path, by identifier in the body, and by filter. Expected: `403` or `404`, and no data from A in any response.
- **Database-layer proof:** a test removes the application-level store filter from a repository and shows that row-level security still returns nothing.
- **Other channels:** cache keys, search queries, background jobs, exports and emails are each tested for cross-store leakage.
- **Completeness gate:** the build fails if a tenant route exists that the suite did not exercise, or if a tenant table lacks its policy.
- **Where:** `apps/api/src/test-support/isolation-cases.ts` generates the cases, and `apps/api/src/isolation.int.test.ts` runs them, the database-layer proof and the job channel. A path attempt must answer `404` (a storefront route that names no resource answers the attacker's own store), and `401` without a credential. In the Storefront API the attacker sends its own store's publishable key, with the victim's identifiers in the path. Each route also gets a control case, the victim on its own store, which must answer neither `401` nor `404`, so a route that refuses everyone does not pass. The gate runs twice: as a unit test, a route whose identifiers the two-store fixture does not provide fails `pnpm test`; as an integration test, a route that was not exercised fails the run.

### 5.2 Money and totals — from P4 (types from P0)

- Golden vectors: documented scenarios with hand-verified results, including the worked example in [Commerce flows §2.3](../architecture/06-commerce-flows.md#23-worked-example).
- Properties: allocations sum exactly; totals equal the sum of parts; no negative amounts; determinism; inclusive and exclusive tax agree within one minor unit per tax line.
- Currencies with zero, two and three decimal places.
- Order totals always equal the totals engine's output for the completed cart.

### 5.3 Inventory — from P2, extended in P4

- Parallel adjustments, reservations, commitments and releases never violate the invariants.
- The last-unit race: many simultaneous buyers, exactly as many successes as stock.
- The movement ledger always sums to the level after any random sequence of operations.

### 5.4 Checkout and payments — from P4

- Simultaneous client return and provider notification create exactly one order.
- Duplicate, delayed and out-of-order notifications change nothing after the first effect.
- A crash at each step of completion leaves a consistent state and a successful retry.
- Amount mismatch creates no order and triggers reversal.
- Discount usage limits hold under concurrent redemption.
- Refunds never exceed the captured amount.
- **Provider conformance suite:** one scenario set — success, authentication required, decline, cancel, partial and full refund, duplicate notification — that every payment adapter must pass, against the provider's sandbox and against a fake.

### 5.5 Authorization — from P1

- A matrix of every system role and staff preset against representative endpoints of every permission. `apps/api/src/authorization.int.test.ts` discovers every route of a store from the contracts and calls each as a staff member in each role, every one joined through an invitation: a role without the route's permission gets `403` with nothing of the store; a role with it gets past authorization. Requests use unknown identifiers and bodies the contract refuses, so an allowed call changes nothing. A completeness test fails when a route or a role was not exercised, so new routes join the matrix without a new test. Two of the roles are a store's own (P8-WP7), which between them hold every permission that such a role may have.
- A build check that every admin route declares a permission: `defineRoute` refuses a route without one (API design §5), so the contracts do not load, and `routes.test.ts` checks the whole catalog.
- Entitlement gates: a feature outside the plan is refused with the documented error.
- The audit log is complete. `apps/api/src/audit.int.test.ts` calls every route whose contract declares an audit action, discovered from the contracts, once successfully over HTTP. It then finds the entry under the request's identifier, with its action, actor and address, in the store's or the platform's log. A failed change leaves no entry. A completeness test fails when an audited route has no scenario.

### 5.6 Security corpora — from P2

- Cross-site-scripting payloads through every rich-text and text field: stored content never executes in admin or storefront. Since P2-WP2 the corpus is `apps/api/src/runtime/security/xss-corpus.ts`. `rich-text.test.ts` runs each payload through the sanitizer: the result has no dangerous markup, a browser parses only allowed elements, attributes and links from it, and sanitizing it again changes nothing. `catalog.int.test.ts` checks what reaches the database through the products API. The storefront's rendering joins in P3.
- Upload corpus: scripted SVG, type-spoofed files, oversized and decompression-bomb images. Since P2-WP1 in `apps/api/src/modules/media/test-support/corpus.ts`, run through inspection by the media module's unit tests and end to end, against RustFS and imgproxy, by `media.int.test.ts`.
- Request-forgery corpus for the outbound fetcher: private, loopback, link-local and metadata addresses; redirects into them; DNS that changes between resolution and connection. Since P2-WP7 in `apps/api/src/runtime/security/outbound-corpus.ts`: `outbound-fetcher.test.ts` runs every address and URL of it, and against a local server the redirects, the limits and a name that resolves elsewhere after the check; `bulk.int.test.ts` imports images at the loopback and metadata addresses through the worker and finds them refused in the error report.
- Log redaction: secrets and personal data never appear in emitted logs.

### 5.7 Themes — from P3

- Every section and preset renders in the theme playground without errors, in both text directions.
- Automated accessibility checks pass on every template.
- **The quality matrix** (`e2e/quality/themes.quality.ts`, since P5-WP8), for each first-party theme on the production build: every template, and every section with each of its presets in each of the theme's looks, passes axe in both text directions and is no wider than a phone's screen nor than 320 px (NFR-COMP-03); the pages keep to the JavaScript budget. `describeTheme` of `@sb/theme-base/testing` holds what needs no browser: the package, the text, the contrast of every look, every section with and without data. A new theme joins `THEMES` in `e2e/support/urls.ts` and calls `describeTheme`.
- Visual regression against approved baselines (`pnpm --filter @sb/e2e test:visual`; CI's Visual regression job on every merge to `main`, since P3-WP10).
- A keyboard-only journey through the reference theme (`e2e/tests/keyboard.spec.ts`): the skip link, the menu to a collection and a product, a variant chosen with the arrow keys, the cart button and search, with a visible focus indicator at every stop.
- Performance budgets (NFR-PERF-06) per template, and Lighthouse's lab budgets (NFR-PERF-01) on the home, product and collection pages, against a production build (`pnpm test:quality`; CI's Storefront quality budgets job, since P3-WP10). The JavaScript budget counts every script a template's page loads, gzip-compressed, in a phone-sized browser: 170 KB each. Lighthouse runs three times per page on its simulated mobile network and judges the median: LCP at most 2.5 s, CLS at most 0.1, total blocking time at most 600 ms and an accessibility score of at least 0.9 fail the job; a performance score under 0.9 warns. Total blocking time is simulated from the machine's own CPU, so the 200 ms of a good score is a target, not a gate, until it holds on CI's machines (P3-WP10's notes). The reports are kept as the job's artifact.
- What a merchant publishes, and a restored version published, is on the storefront within five seconds (since P5-WP4), in the same job (`e2e/quality/publish.quality.ts`): development servers are too slow to say.
- Editor timings (NFR-PERF-08, since P5-WP3) in the same job, against the built admin and storefront: from the input event to the painted frame of the preview, 40 samples of each kind, at most 150 ms for what the browser shows itself and 800 ms for what the server renders, at the 95th percentile, the pause before saving included (`e2e/quality/editor.quality.ts`).
- Template validation corpus: valid documents pass; each class of invalid document is rejected with a path-level error. Since P3-WP1 in `packages/theme-sdk/test/corpus.ts`, against the fixture theme of `packages/theme-sdk/test/fixture-theme/`; `validate.test.ts` checks each invalid document's exact issues and that the corpus covers every issue code. Type-level tests of setting inference are in `packages/theme-sdk/src/inference.test-d.ts`.
- Manifest-diff check: a patch or minor theme release is additive.

### 5.8 Migrations — from P0

- Migrations apply to an empty database and to a copy of the previous release's schema.
- Migration lint: tenant-table rules, lock timeouts, concurrent index creation.
- The previous application version runs its integration tests against the new schema (compatibility).

## 6. End-to-end journeys

Journey numbers refer to [UX §7](../product/04-ux-and-information-architecture.md#7-key-journeys).

| Journey | Covered scenario | From |
| --- | --- | --- |
| J1 | Sign up → verify email → create store → reach the admin home | P1 |
| J7 | Invite staff with a restricted role → the invitee sees only permitted areas | P1 |
| J2 | Create a product with options, variants and images → visible in the list | P2 |
| — | Import a product CSV → products exist → re-import creates no duplicates | P2 |
| — | Storefront by host: two stores render their own themes and catalogs; unknown host shows 404 | P3 |
| — | Collection filter, sort and search; product variant selection updates price and URL | P3 |
| — | Product price change in admin is visible on the storefront within the propagation target | P3 |
| J4 | Guest purchase by card on a mobile viewport → confirmation page → confirmation email | P4 |
| J4 | Purchase requiring authentication; declined card; cash on delivery; discount code; last unit | P4 |
| J5, J6 | Fulfill with tracking → the shopper's order page and emails; partial refund with restock; refund through the gateway | P4 |
| — | Shopper signs in with an email code → sees order history | P4 |
| J3 | Editor: add, edit and reorder sections → preview on mobile → publish → storefront updated | P5 |
| — | Editor by keyboard only | P5 |
| J8 | Connect a custom domain against the fake provider; on staging against a real test domain | P5 |
| — | Abandoned checkout → recovery email → restored cart (`apps/api/src/abandoned-checkouts.int.test.ts`; the link in a browser: `e2e/tests/recovery.spec.ts`) | P6 |
| — | Analytics dashboard matches orders for a seeded period (`apps/api/src/modules/analytics/analytics.int.test.ts`; in a browser, with consent and pixels: `e2e/tests/tracking.spec.ts`) | P6 |
| J9 | Trial → subscribe → upgrade → failed payment → grace → suspension → reactivation | P7 |
| J10 | Platform staff impersonation with reason → merchant sees the audit entry | P7 |

End-to-end tests use stable, role-based selectors, never timing-based waits. Each journey runs on desktop and mobile viewports; storefront journeys also run in a right-to-left locale.

## 7. Test data

- **Factories** in `packages/testing` build valid entities with sensible defaults and explicit overrides. Tests state only what matters to them.
- **Isolation between tests:** each integration test runs in its own store, or in a transaction rolled back at the end. No test depends on another's data.
- **Deterministic inputs:** injected clock and identifier generator; seeded random data; property tests print the seed needed to reproduce a failure.
- **Seed data** (`pnpm db:seed`) creates demo stores for development and for end-to-end tests, including a **large store** (10,000 products) used for query plans and performance checks. Since P2-WP2 the large store is `demo-large`. The `large-catalog` step generates its catalog in the database (`packages/db/src/seed/large-catalog.ts`): a quarter of the products have six variants, 22,500 variants in all. `catalog-performance.int.test.ts` generates the same catalog in a test store and holds the product list to NFR-PERF-04.
- **No production data** in any test environment, ever.
- **External providers:** unit and integration tests use fakes implementing the port; conformance and nightly runs use provider sandboxes.

## 8. Non-functional testing

| Type | What | When |
| --- | --- | --- |
| **Load** | Storefront rendering, cached and uncached; Storefront API; checkout throughput at the NFR-SCAL-01 design capacity | Baseline in P3 and P4; full run in P7. The storefront's: `pnpm load:storefront`; the checkout's: `pnpm load:checkout` (k6). Baselines in [operations](../operations/load-baseline.md) |
| **Flash sale** | One store at 500 checkouts per minute while others are measured (NFR-SCAL-02) | P4 (part of `pnpm load:checkout`), P7 |
| **Soak** | Sustained realistic load for several hours; memory, connections, queue depth stay flat | P7: `pnpm load:soak` (two hours unless told otherwise) |
| **Noisy neighbor** | One store asked far beyond its limits while another is measured (NFR-SCAL-04) | P7: `pnpm load:noisy` |
| **Fault injection** | Loss of Valkey, search, worker, a provider, a database failover | P4 for payment paths (`payment-faults.int.test.ts`: a crash after each step, lost answers, notifications, Valkey cut or silent behind a proxy); P7 for all (`dependency-faults.int.test.ts`: the database cut and back, search cut or silent, a mail server that refuses) |
| **Restore drill** | Point-in-time restore meets recovery objectives | Before M2; quarterly after |
| **Security** | Dynamic scan before each milestone; independent penetration test | Milestones; before GA |
| **Accessibility audit** | Manual audit with assistive technology | Before GA |
| **Usability** | Moderated sessions with first-time merchants (n ≥ 5) on J1 and J3 | End of P5; before GA |

## 9. Unreliable tests

A test that fails without a code defect is a defect itself. It is quarantined within one working day with a tracking note, fixed or deleted within a week, and never "fixed" by adding retries or sleeps. The quarantine list is reviewed at every phase gate and must be empty to pass it.

## 10. Gates

| When | Must pass |
| --- | --- |
| **Every pull request** | Lint, type check, unit, integration, contract diff, component tests, end-to-end smoke set, mandatory suites, coverage floors, security scans, budgets for changed front ends |
| **Every merge to `main`** | Everything above, plus the full end-to-end set, visual regression, and a synthetic purchase on staging |
| **Nightly** | Full end-to-end across browsers, provider-sandbox conformance, dependency audit, consistency checks on staging |
| **Each milestone** | Load and fault tests for that milestone's scope, dynamic security scan, the milestone's NFR demonstrations ([Roadmap §4](../delivery/01-roadmap.md#4-milestones-and-gates)) |
