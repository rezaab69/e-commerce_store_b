# Implementation Checklist

> **Status:** Baseline v1.0 · **Date:** 2026-11-15 · **Related:** [Roadmap][roadmap] · [Engineering standards][std] · [Functional requirements][fr]

This is the working document of the project: every work package of phases P0–P8, task by task, each with a verification step. It is updated continuously — ticking a box here is part of finishing the work.

## How to work this checklist

1. **Pick.** Take the first unchecked work package whose dependencies are complete, unless a specific one is requested. The order within a phase is the recommended order.
2. **Prepare.** Read the work package, the specification sections under **Spec**, and any ADR they cite. Read the current documentation of any library about to be used for the first time ([Tech stack §6][stack]).
3. **Plan briefly.** State the steps. If the specification is unclear or seems wrong, resolve that first — update the document or write an ADR — before writing code.
4. **Build.** Tests first for domain logic. Small, reviewable changes. Follow the [engineering standards][std].
5. **Verify.** Run the work package's **Verify** step and the [Definition of Done][std]. Report what actually happened, including failures.
6. **Record.** Tick the tasks, update the progress table, and write deviations or follow-ups in a `Notes:` line under the work package. Update specifications in the same change if behavior differs from them.
7. **Stop at the boundary.** Summarize what was done and name the next work package.

**Conventions.** `- [ ]` open · `- [x]` done. A task marked *(optional)* may be skipped with a note. **Covers** lists the functional requirements the work package delivers. **Needs decision** refers to the open decisions in [Product vision §11][vision].

## Progress

| Phase | Name | Work packages | Done | Status |
| --- | --- | --- | --- | --- |
| P0 | Foundations | 8 | 7 | In progress: P0-WP8 is built, its Verify waits for the server |
| P1 | Identity, tenancy and admin shell | 9 | 9 | Complete |
| P2 | Catalog, media and inventory | 7 | 6 | In progress |
| P3 | Storefront and theme engine | 10 | 10 | Complete |
| P4 | Cart, checkout, payments and orders | 12 | 11 | In progress |
| P5 | Visual builder, content and domains | 14 | 11 | In progress: P5-WP7, P5-WP9 and P5-WP14 are built; their Verifies wait for staging, for people and for the browser tests in CI |
| P6 | Customers, marketing and analytics | 10 | 9 | In progress: P6-WP3 is built; its legal question (P6.3.4) waits for advice |
| P7 | Billing, platform operations and launch | 10 | 5 | Built. Open: P7-WP6 to P7-WP10 wait for people (counsel, a penetration tester, an accessibility auditor, a native speaker) and for the servers; [go-live](../operations/go-live.md) lists it all |
| P8 | Extensibility and ecosystem | 7 | 6 | Built. Open: publishing the SDK of P8-WP1 waits for the owner's npm account, and paid listings (P8.5.3) for the owner's decision |
| | **Total** | **87** | **74** | |

Milestone gates: M0 ☐ · M1 ☐ · M2 ☐ · M3 ☐ · M4 ☐ — criteria in [Roadmap §4][roadmap].

---

## Phase 0 — Foundations

Goal: a running skeleton where quality, tenant isolation and observability are enforced before the first feature. Gate: **M0**.

### P0-WP1 — Repository and tooling

**Depends on:** — · **Spec:** [Standards §1–3][std] · [Tech stack §2–5][stack]

- [x] P0.1.1 — Initialize the git repository (`main`) with `.gitignore`, `.gitattributes` (LF line endings), `.editorconfig`, `.nvmrc`, and a root `package.json` declaring `engines` and `packageManager`
- [x] P0.1.2 — pnpm workspace (`apps/*`, `packages/*`, `themes/*`, `tools/*`, `e2e`) with a version catalog; Turborepo tasks `build`, `dev`, `lint`, `typecheck`, `test`, `test:integration`
- [x] P0.1.3 — `packages/config`: strict TypeScript bases, ESLint flat configuration with type-aware rules, Prettier
- [x] P0.1.4 — Git hooks with lefthook: format and lint staged files; Conventional Commits check
- [x] P0.1.5 — Pin the stack: install the versions in the tech-stack document, confirm they resolve and build together, and record any deviation in that document
- [x] P0.1.6 — `packages/core`: `Result`, typed errors, TypeID encoding with a prefix registry, `Money` value type with currency exponents, injectable clock and identifier generator — all unit-tested
- [x] P0.1.7 — dependency-cruiser rules for workspace dependency directions; knip configuration
- [x] Verify — on a fresh clone, `pnpm install`, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass on Windows and on Linux

Notes: Completed 2026-11-16. Nothing is committed yet, so Verify ran on clean copies of the files Git tracks instead of a clone: on Windows 10 and on Ubuntu 24.04 under WSL 2, each with Node 26.7.0 and pnpm 12.21.0, a frozen-lockfile install, lint, typecheck and test all pass; `@sb/core` has 143 unit and property tests at 100% coverage. The ESLint rules and the dependency rules were also run against deliberate violations, and every one was reported. Library packages export their TypeScript source and have no build step ([Standards §3][std]). Stack findings (pnpm without Corepack, pnpm 12's supply-chain defaults, the `vite` peer of Vitest 5, `openapi-typescript` for P8) are in [Tech stack §3.6][stack]. The ISO 4217 exponent table was created here; P4.1.1 builds the money operations on it. Follow-up for P0.6.6: the root `prepare` script runs `lefthook install`, which fails where there is no `.git` directory, so container builds must install with `--ignore-scripts`.

### P0-WP2 — Local infrastructure

**Depends on:** P0-WP1 · **Spec:** [Infrastructure §3][infra] · [Data model §1.1][data]

- [x] P0.2.1 — Prerequisite: Docker is available on the development machine (Docker Desktop with the WSL 2 backend on Windows)
- [x] P0.2.2 — `infra/docker/compose.yaml`: PostgreSQL 18, Valkey, Meilisearch, an S3-compatible storage emulator, imgproxy, Mailpit — pinned versions, health checks, named volumes
- [x] P0.2.3 — Cross-platform scripts `infra:up`, `infra:down`, `infra:reset`, `infra:logs`
- [x] P0.2.4 — Idempotent bootstrap: database roles (`sb_migrator`, `sb_runtime`, `sb_system`), schemas, extensions, storage bucket, search key
- [x] P0.2.5 — Typed configuration: one Zod environment schema per app, `.env.example` files, refusal to start on invalid configuration
- [x] P0.2.6 — Local setup guide in the root `README.md`: prerequisites, ports, troubleshooting
- [x] Verify — `pnpm infra:up` reports every service healthy; the bootstrap runs twice without error

Notes: Completed 2026-11-16 on Windows 10 with Docker Desktop (Engine 29.9.3, Compose 5.7.0); not run on Linux, which this Verify step does not require. `pnpm infra:up` brought all six services to healthy and ran the bootstrap; `pnpm infra:bootstrap` twice and `infra:up` again on the running stack exited 0 and changed nothing; `infra:reset` rebuilt everything from empty volumes. Checks run independently of the tool's own report also passed: `sb_runtime` has DML in `tenant`, no access to `platform` tables, no DDL and no row-level-security bypass, and `sb_system` has DML in `platform`; passwords are required for connections from outside the container (inside it, the image trusts loopback, which the bootstrap uses); the search key cannot manage keys; the bucket refuses anonymous reads and admits browser uploads only from the admin origin; imgproxy refuses unsigned URLs and sources outside the bucket; Mailpit receives SMTP. The local object storage is RustFS, because MinIO's community edition is no longer maintained; that choice and the other findings are in [Tech stack §3.7][stack]. P0.2.5: no app exists yet, so the helpers are in `@sb/config/env`, with a lint rule that confines `process.env` to modules named `env.ts`; the first schema is that of the infra commands (`tools/infra`), and each app adds its own `env.ts` and `.env.example` when it is created (P0.3.1, P0.5.4, P0.5.5). On this machine a locally installed PostgreSQL holds port 5432, so the git-ignored `.env` sets `SB_POSTGRES_PORT=15432`; the README's troubleshooting covers the case.

### P0-WP3 — API skeleton

**Depends on:** P0-WP2 · **Spec:** [Architecture §6][arch] · [API design §2–3, §7][api] · [Standards §4][std]

- [x] P0.3.1 — `apps/api`: NestJS on Fastify, typed configuration (`env.ts` built on `@sb/config/env`, `.env.example`), graceful shutdown, entry points `main.ts` (HTTP) and `worker.ts` (jobs)
- [x] P0.3.2 — Request pipeline: request identifier, W3C trace context, structured logging with a redaction list, global mapping of errors to problem details
- [x] P0.3.3 — Contract layer: `defineRoute` in `packages/contracts`; a binding decorator that applies Zod validation; a build check that routes and contracts match one to one
- [x] P0.3.4 — OpenAPI 3.1 generation from contracts (`pnpm openapi`); reference UI in non-production environments
- [x] P0.3.5 — `/healthz`, `/readyz` (database and Valkey checks), and a version endpoint
- [x] P0.3.6 — Module template and `pnpm gen:module`; dependency-cruiser rules for module boundaries inside `apps/api`
- [x] P0.3.7 — Worker: BullMQ connection, one sample queue and processor, graceful drain
- [x] Verify — health endpoints respond; OpenAPI is generated; a deliberate cross-module import fails `pnpm lint`; example unit and integration tests pass

Notes: Completed 2026-11-17 on Windows 10 (Node 26.7.0, pnpm 12.21.0) with the services of `pnpm infra:up`; not run on Linux, which this Verify step does not require. Verify:

- `/healthz`, `/readyz` and `/version` answered 200 from the compiled API (`node dist/main.js`) and from the integration tests. Those tests also cover readiness with the database unreachable (503), with Valkey unreachable (200, `degraded`) and with refused credentials (503).
- `pnpm openapi` wrote `apps/api/dist/openapi/system.json` (OpenAPI 3.1.1). No separate OpenAPI validator was run; P1.6.6 brings the contract tooling.
- Two modules made by `pnpm gen:module` were given three forbidden imports: one into another module's internals, one of a higher tier, and a framework import in `domain/`. `pnpm lint` failed with four dependency-cruiser errors, while a downward import through `index.ts` passed. The modules were then removed.
- `pnpm lint`, `pnpm typecheck`, `pnpm test` (429 unit tests; `@sb/api` 105 at 91% line coverage) and `pnpm test:integration` (8 tests) pass.
- `pnpm dev` starts the API and the worker; the front ends join with P0-WP5.

Decisions and library findings are in [Tech stack §3.8][stack]:

- a `tsc` build;
- a thin job layer on BullMQ instead of `@nestjs/bullmq`;
- readiness treats Valkey as non-critical, as system architecture §15 requires;
- JSON-only bodies;
- `Connection: close` while draining.

Specification changes:

- API design §2, §3, §7 (codes `payload_too_large` and `unsupported_media_type`; `meta` in problem details; a malformed path parameter answers 404), §10.4 (`GET /version`) and §12;
- data model §2 (`req`);
- system architecture §6.3 (`bulk` placed; the tier table `apps/api/module-tiers.json`).

Follow-ups:

- P0.6.6: the API image must set `APP_ENV=production`, and should not ship the ESLint packages that `@sb/config` brings along with the environment helpers (split the helpers out or prune at build).
- P0.7.1: OpenTelemetry replaces the in-house `traceparent` handling.
- P4: provider webhooks need the raw request body, which the JSON parser does not keep.

### P0-WP4 — Database foundation

**Depends on:** P0-WP3 · **Spec:** [Data model §1][data] · [Standards §6][std] · [Architecture §7.3][arch]

- [x] P0.4.1 — `packages/db`: Drizzle setup with one schema folder per module; `db:generate`, `db:migrate`, `db:check`, `db:seed`
- [x] P0.4.2 — `tenant.current_store_id()` and a `tenantTable` helper adding `store_id`, `unique (store_id, id)`, forced row-level security and the standard policy
- [x] P0.4.3 — `withStore(storeId, fn)` transaction helper; request-scoped unit of work for NestJS; a separate system data source that lint restricts to designated folders
- [x] P0.4.4 — Infrastructure tables `outbox_events`, `processed_events`, `idempotency_keys`, partitioned where specified
- [x] P0.4.5 — Migration lint: tenant-table rules, lock timeout, concurrent index creation
- [x] P0.4.6 — Integration-test harness in `packages/testing`: PostgreSQL and Valkey containers, migrations applied once, isolation per test
- [x] P0.4.7 — Seed framework with deterministic data, extended by later phases
- [x] Verify — migrations apply to an empty database in CI; a smoke test proves a tenant row is invisible without the store setting and with the wrong one

Notes: Completed 2026-11-17 on Windows 10 with Docker Desktop. CI does not exist until P0-WP6, so "in CI" was met by its equivalent: every integration run starts an empty PostgreSQL 18 container, applies the bootstrap and the migrations, and `@sb/db`'s tests check the history, the outbox partitions and the runtime role's grants. Results: `pnpm lint` (now with `drizzle-kit check` and the migration lint), `pnpm typecheck`, `pnpm test` (all packages) and `pnpm test:integration` (41 tests in containers: harness 5, database 24, API 12) pass. The smoke test (`tenant-isolation.int.test.ts`) shows a tenant row invisible without the store setting and with another store, unwritable for another store, and the setting ending with its transaction. `pnpm db:migrate` applied both migrations to the local database and then nothing; `pnpm db:seed` runs (no steps yet). A deliberate import of `@sb/db/system` from `apps/api/src/runtime/` failed `pnpm lint:deps`. Deviations and findings: migrations run with an in-house runner, because drizzle-kit's runs every migration in one transaction, which rules out `CREATE INDEX CONCURRENTLY`; drizzle-kit cannot write `FORCE ROW LEVEL SECURITY`, so the review adds it and the lint enforces it; `idempotency_keys` gained `id` and `created_at` (data model §1.2, §1.4); the API's integration tests moved from the local services to the containers; 17 new files were formatted with `prettier --write`. Follow-ups: P1-WP5 schedules `platform.create_monthly_partitions` (the migration created twelve months); P1.5.1 decides how a partitioned tenant table meets `UNIQUE (store_id, id)`, which PostgreSQL allows only with the partition key.

### P0-WP5 — Front-end skeletons

**Depends on:** P0-WP3 · **Spec:** [Standards §7][std] · [UX §9–10][ux]

- [x] P0.5.1 — `packages/ui`: Tailwind preset, design tokens as CSS variables, base components (button, input, select, dialog, toast, table, skeleton)
- [x] P0.5.2 — `packages/i18n`: ICU catalogs; money, date and number formatters; locale and direction utilities
- [x] P0.5.3 — `packages/api-client`: typed client derived from contracts, without code generation
- [x] P0.5.4 — `apps/admin`: Vite, React, TanStack Router and Query; placeholder shell; error boundary; a development switch for language and direction; typed configuration (`env.ts`, `.env.example`)
- [x] P0.5.5 — `apps/storefront`: Next.js App Router; host-resolution stub; "store not found" page; health route; typed configuration (`env.ts`, `.env.example`)
- [x] P0.5.6 — `e2e`: Playwright project with smoke tests for admin and storefront, including an automated accessibility check
- [x] Verify — `pnpm dev` starts api, worker, admin and storefront; the admin shows the API version through the typed client; smoke tests pass; the admin renders correctly in a right-to-left locale

Notes: Completed 2026-11-17 on Windows 10 (Node 26.7.0, pnpm 12.21.0) with the services of `pnpm infra:up`; not run on Linux, which this Verify step does not require. Verify:

- `pnpm dev` started the API, the worker, the admin (`localhost:5173`) and the storefront (port 3000). Through the admin's `/api` proxy, `GET /version` answered 200; a store host that does not exist got the platform 404 on every path; `/healthz` answered on any host.
- `pnpm test:e2e`: 12 Playwright tests pass on a desktop and a mobile viewport. The admin shows the API version read through the typed client. In the `ar-XB` pseudo-locale, `<html>` is `dir="rtl"`, the navigation sits at the inline start (the right) and nothing overflows; in `en-XA` the text is 40% longer without overflow. The storefront answers an unknown store with 404 and serves its health route on any host. axe finds no WCAG 2.2 AA violation on any of these screens. The full-page right-to-left screenshots were reviewed by eye.
- `pnpm lint`, `pnpm typecheck`, `pnpm test` (588 unit and component tests in 13 packages; i18n 100%, api-client 94% and ui 89% branch coverage), `pnpm test:integration` (41) and `pnpm build` pass. A probe file with literal text, a literal `aria-label` and physical utilities (`ml-2`, `text-left`) failed ESLint with three errors, and was then deleted.

Decisions and findings (tech stack §3.9):

- Two pseudo-locales, generated from the English catalog, stand in for translations in development builds and tests: `en-XA` (accented, 40% longer) and `ar-XB` (right to left). The admin ships in English (product vision D1).
- `createReactConfig` in `@sb/config` adds ESLint React and rules against literal text and physical layout utilities; `eslint-plugin-jsx-a11y` does not support ESLint 10.
- In P0 the storefront uses use-intl's `createTranslator`; next-intl joins in P3.
- The API client resolves to the success body, validated by its contract, and rejects with an `ApiError` carrying the problem details.
- The admin reaches the API through its server's `/api` proxy.
- The storefront starts without `--hostname`: Next.js 16.4 breaks proxy rewrites when it is started with `127.0.0.1`. The storefront development server therefore listens on every interface, unlike the local services.
- New dependency rules: the front ends never import `db` or `testing`; `ui` depends on nothing in the workspace, `i18n` only on `core`, and `api-client` only on `contracts` and `core`.
- A `tools/infra` test that starts a Node.js process took more than Vitest's 5-second default while every package's tests ran at once; its timeout is now 30 seconds.

Follow-ups:

- P0.6.1: the end-to-end job needs the local services and `pnpm --filter @sb/e2e install-browsers`. It may run against production builds (`vite preview`, `next start`) instead of the development servers, but the admin's language switch exists only in development builds.
- P0.6.6: the storefront image must start Next.js without `--hostname` or with `0.0.0.0`.
- P0.8.3 and P1.6.2: deployed admin builds call `api.<PLATFORM_DOMAIN>` across origins, which needs the cross-origin allow-list and the admin's run-time configuration.
- P1.8: the shell's store switcher, full navigation and narrow-screen drawer, and the shared composites, including form fields bound to contract schemas.
- P3: next-intl and the `allowBuilds` decisions for its install scripts. P3.4.1 replaces the stub lookup of `apps/storefront/src/stores/host.ts`.

### P0-WP6 — Continuous integration and quality gates

**Depends on:** P0-WP4, P0-WP5 · **Needs decision:** D7 · **Spec:** [Infrastructure §6.1][infra] · [Testing §10][test]

- [x] P0.6.1 — Pull-request workflow: cached install, lint, type check, unit, integration, build, end-to-end smoke; superseded runs cancelled
- [x] P0.6.2 — Security gates: static analysis, dependency audit, secret scanning, license check
- [x] P0.6.3 — Coverage reporting with a floor per package
- [x] P0.6.4 — Automated, grouped dependency updates
- [x] P0.6.5 — Pull-request template containing the Definition of Done; code owners for sensitive paths; documented branch protection
- [x] P0.6.6 — Container images for `api`, `worker` and `storefront`: multi-stage, non-root, with a software bill of materials
- [x] Verify — a pull request with a failing test, a lint error or a boundary violation is blocked; the pipeline completes in under ten minutes

Notes: Built 2026-11-18 on Windows 10 (Node 26.7.0, pnpm 12.21.0); verified on GitHub on 2026-11-21. D7 is taken at its default, GitHub with GitHub Actions. The pipeline, its local commands, the policies and the branch protection are in [delivery pipeline][pipeline].

Verify, on the private repository with both rulesets and the repository settings of [delivery pipeline §6][pipeline] applied. The repository is private and no GitHub credentials are used in these sessions, so the runs were read on GitHub by the product owner, who reported every result as expected; exact durations were not recorded here.

- Three pull requests, each from `main` with one fault: a test with a wrong expectation (`packages/core/src/clock.test.ts`), an ESLint error made in GitHub's web editor, where no local hook runs (`Date.now()` in `packages/core/src/clock.ts`, rejected by `no-restricted-syntax`), and an import of the system data source from `apps/api/src/runtime/` (`db-system-data-source-restricted`). Each failed its check, and merging was blocked. Before pushing, the boundary violation was confirmed locally to pass ESLint and the type check and to fail only `pnpm lint:deps`.
- A pull request with a real change passed every check. It keeps Dependabot from proposing TypeScript 7, which it had proposed on its first run although tech stack §3.1 keeps 6.0.
- The pipeline completed within the ten-minute target.

What ran locally beforehand:

- Every gate through its root script: `pnpm coverage:report` (14 packages, all at or above their floors), `pnpm check:budgets` (admin initial JavaScript 166.5 kB of 300 kB gzip), `pnpm security:audit` (passes; one high advisory accepted by a reviewed exception, three moderate reported), `pnpm security:licenses` (730 packages permitted), `pnpm security:secrets` (no leak after two reviewed false positives), `pnpm security:code` (206 Semgrep rules; two false positives suppressed on their lines), `pnpm security:workflows` (actionlint and zizmor clean) and `pnpm api:diff HEAD` (no breaking change). The contract diff was also shown to fail, with `api-path-removed-without-deprecation`, when `GET /version` is removed.
- The three images build and pass the smoke test of the `Container image` job, run by hand: each runs as uid 1000 with `APP_ENV=production` and only placeholder addresses. The API answers `/healthz` and `/version` with 200 and `/readyz` with 503 (no database). The worker keeps running while Valkey is unreachable. The storefront answers `/healthz`, and an unknown store host gets the platform's 404 page on `/` and `/products/lamp`. Syft 1.57.1 wrote an SPDX 2.3 bill of materials for each: API 522 packages and storefront 294, including the base image's Debian packages and npm; neither image contains ESLint or TypeScript. Sizes: API and worker 510 MB, storefront 408 MB, of which the Node.js base image is 355 MB. The first API image was 1.49 GB: `pnpm fetch` places every package of the lockfile in `node_modules/.pnpm`, and a filtered production install does not remove the others, so the build now reinstalls from the store after compiling.
- `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. `@sb/ci` has 93 tests; a repository test keeps the Dockerfiles' pnpm and Node.js versions and the ruleset's required checks in step with `package.json`, `.nvmrc` and the workflows.

Decisions and findings ([tech stack §3.10][stack]):

- The gates that are more than one command live in a new tool, `tools/ci` (`@sb/ci`), as tested policy code, and run the scanners from images pinned by digest, so each check runs identically on a laptop and in CI.
- Static analysis is Semgrep Community Edition, not CodeQL, and secrets are scanned by the gitleaks program, not its action: both work on a private repository without a paid plan.
- High and critical advisories block unless a reviewed exception covers them for at most 30 days (NFR-SEC-08). picomatch has one, until 2026-12-17: no fixed version exists, and only build tools reach it, with this repository's own patterns.
- Licenses: permissive ones, CC-BY-4.0 for data and MPL-2.0 are allowed; sharp's LGPL libvips has a named exception.
- The API contract diff (API design §9) runs on every pull request against the base branch, with oasdiff; there is no override.
- Dependency updates come from Dependabot, weekly, grouped, after a seven-day cooldown; minor and patch npm updates are approved and auto-merged by a workflow once every check passes.
- Branch protection is two rulesets kept as code (`.github/rulesets/`): checks and pull requests, which nobody can bypass; and reviews with code owners, which repository administrators may bypass through a pull request while there is a single maintainer.
- `@sb/config`'s ESLint plugins became development dependencies (follow-up of P0-WP3), so production installs leave ESLint and TypeScript out.
- The pull-request template also has a security checklist, which security and compliance §15 requires.

Follow-ups:

- P0.8.2: push the images of `main` with the bill of materials attached as a registry attestation; run migrations from the API image.
- P0.8.3: leave `.vite/manifest.json` out of the deployed admin files.
- ~~P2-WP7: add the hardened fetcher's path to `.github/CODEOWNERS`.~~ Done in P2-WP7.
- P0.7.2: while Valkey is unreachable, the worker logs a `worker.error` line on every reconnection attempt, about one a second; the API reports such an outage once and its recovery once.
- ~~P3-WP10: the storefront's budgets join `BUDGETS` in `tools/ci/src/policy.ts`.~~ Measured in a browser instead (P3-WP10's notes): every template renders through one Next.js route, so the build cannot tell them apart.
- When a second maintainer joins: remove the administrators' bypass from `main: review`.

### P0-WP7 — Observability baseline

**Depends on:** P0-WP5 · **Spec:** [Infrastructure §8][infra]

- [x] P0.7.1 — OpenTelemetry in api, worker and storefront: traces and metrics; automatic instrumentation for HTTP, PostgreSQL, Valkey and queues; OTLP export
- [x] P0.7.2 — Log correlation: trace, request, store and actor identifiers on every line; a test proving that secrets and personal data are redacted
- [x] P0.7.3 — Error tracking with release and environment tags and source maps
- [x] P0.7.4 — Rate, error and duration metrics per route; depth, age and failure metrics per queue
- [x] P0.7.5 — *(optional)* Local profile with a collector and a trace viewer
- [x] Verify — one request produces a single trace from storefront through API to the database

Notes: Completed 2026-11-21 on Windows 10 (Node 26.7.0, pnpm 12.21.0) with the services of `pnpm infra:up` and its new telemetry profile; not run on Linux, which this Verify step does not require. Verify:

- With `SB_TELEMETRY=true` and `OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318` for the API and the storefront, one `GET /healthz/api` to the storefront, sent with `traceparent: 00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01`, produced a single trace with that identifier in the local viewer (Jaeger 2.23). Its spans, each the child of the one before: storefront `GET /healthz/api` (child of the caller's span), `executing api route (app) /healthz/api`, `fetch GET http://127.0.0.1:4000/readyz`, the outgoing `GET`; then API `GET /readyz` with `pg-pool.connect`, `pg.query:SELECT storebuilder` and the Valkey `ping`.
- The collector's Prometheus endpoint showed `http_server_request_duration_seconds` per service, route and status (the storefront's `/healthz/api` with 200 and with 503 and `error_type="503"`; the API's `/readyz` and `/healthz`), `bullmq_queue_jobs` per state, `sb_queue_oldest_waiting_job_age_seconds`, and pg's own pool and query metrics.
- With Valkey stopped for 15 seconds, the worker logged one `worker.error` and one `worker.recovered` (11 suppressed errors) instead of a line a second (follow-up of P0-WP6).
- `pnpm lint`, `pnpm typecheck`, `pnpm test` (15 packages at or above their floors; `@sb/telemetry` 43 tests, `@sb/api` 108 at 88% function coverage), `pnpm test:integration` (43; the API's now prove that a request continues the caller's trace down to its PostgreSQL spans, and that a job continues its producer's trace while BullMQ's own polling starts none), `pnpm test:e2e` (14, with the storefront's API check), `pnpm build`, `security:audit`, `security:licenses` (757 packages), `security:workflows`, `coverage:report` and `check:budgets` pass. `security:secrets` scans the Git history, which holds none of this uncommitted work, so the same gitleaks image also scanned the changed directories directly: only the reviewed false positive of `tools/infra/src/env.test.ts` was found. `security:code` (Semgrep, 206 rules) found nothing, but it scans files Git tracks, and its 207 targets did not include this work package's new files even once they were marked intent-to-add: the pull request's run is the first to cover them.

Decisions and findings ([tech stack §3.11][stack]):

- A new package, `@sb/telemetry`, holds what the API, the worker and the storefront share: starting OpenTelemetry, the settings, the error reporter and safe error serialization. Without `OTEL_EXPORTER_OTLP_ENDPOINT` nothing is exported, but traces are still started and propagated.
- The API's HTTP server span is the request pipeline's own, which replaces the in-house `traceparent` handling (`trace-context.ts` is removed); pg, ioredis and `fetch` are instrumented. The worker continues the producer's trace through BullMQ's telemetry option; BullMQ's internal operations run untraced.
- Rate, errors and duration per route are derived from every server span (the sampler records all of them and exports the sampled ones), so the API and Next.js produce the same metric.
- Error tracking is built on `@sentry/core` alone: `@sentry/node` 11 would bring its bundler plugins and the FSL-licensed `sentry` CLI into production installs. Reports carry release `storebuilder@<commit>`, environment, service, route and store, and link to their trace.
- Server stack traces are mapped to the sources in the process (`--enable-source-maps` with the maps `tsc` and Next.js write), so nothing has to be uploaded for them; uploading browser source maps comes with browser error tracking.
- A failed query's parameters reached log lines through drizzle-orm's error message, and pg's `detail` quoted row values: errors are now serialized through an allow-list, and pino's habit of copying an error's raw message into `msg` is closed too.
- Exported spans never carry a query string, and the API's server span records the route template, never the path.
- The storefront gained `GET /healthz/api` and the setting `API_URL`; the local profile is one Jaeger 2.23 image that collects OTLP traces and metrics.

Deviations: P0.7.3's source maps are applied in the process rather than uploaded at build (infrastructure §8 now says so). The integration test asserts PostgreSQL spans only: Vitest loads the CommonJS ioredis past the import hook, while the real process instruments it, as the Verify trace shows. 12 files written in this work package were formatted with `prettier --write`.

Follow-ups:

- P0.8.1 and P0.8.2: a collector in staging that keeps every trace with an error and samples the rest (tail sampling), the telemetry and error-tracking settings of each service, and `API_URL` for the storefront.
- P0.8.3: error tracking in the admin's browser bundle and the upload of its source maps, with the run-time configuration.
- P1.3.1 and P1.3.3: the tenant interceptor and the job base class call `annotateCorrelation` with the store and the actor; the unit of work already adds the store.
- `tools/ci/src/policy.ts`: the audit reports the picomatch exception as unused (the advisory no longer matches; the lockfile is unchanged); remove it.
- Turborepo's strict environment passes no shell variables to `pnpm dev`: locally, the telemetry settings go in `apps/api/.env` and `apps/storefront/.env`.

### P0-WP8 — Staging environment and delivery pipeline

**Depends on:** P0-WP6 · **Needs decision:** D3, D4 · **Spec:** [Infrastructure §2, §4–7][infra]
*May be scheduled later, but must be complete before the M1 gate.*

- [x] P0.8.1 — Infrastructure as code for staging: network, PostgreSQL, Valkey, object storage, search, container services, secrets, DNS for the staging platform and stores domains
- [x] P0.8.2 — Deployment workflow: build and push images, pre-deploy migrations, rolling update, smoke tests, automatic rollback on failure
- [x] P0.8.3 — Admin deployed as static files behind the CDN, with runtime configuration
- [x] P0.8.4 — Secrets from the secret manager; none in the repository or in pipeline logs
- [x] P0.8.5 — First runbooks: deploy, roll back, migrate, restore
- [ ] Verify — a merge to `main` reaches staging without manual steps; `/readyz` is green; one rollback has been rehearsed

Notes: Deferred on 2026-11-22 by the product owner (no dependency on AWS, Cloudflare or a similar hosted service), taken up and built on 2026-12-24.

- **Decisions of 2026-12-24** ([ADR-023](../adr/0023-staging-on-one-linux-server.md)). D3 for staging: one Linux server from any provider, run with Docker Compose and Caddy. D4 for staging: two registered domains, names still open. Deployment by GitHub Actions and GitHub's container registry.
- **Built** (`infra/staging/`, [runbook](../operations/staging.md)): `provision.sh` prepares an empty server; `storebuilder` deploys, rolls back, backs up, restores and reports; `staging.yml` publishes five images with their bill of materials and deploys them; `tools/infra/src/deployed` prepares the storage and the search key, checks the live release and buys something in it.
- **Verify is open: there is no server yet.** What it needs from the product owner: a server, two domains with DNS records, and the deploy key and variables on GitHub (runbook, Set up a server). `staging.yml` does nothing until `STAGING_HOST` is set.
- **Rehearsed instead** on 2026-12-24 on the development server with `infra/staging/rehearse.sh`: two deployments, the second with 156 visits during it and none failed; a release whose worker stops (the live one was not touched); a release whose storefront fails every page (switched back by itself); a rollback by hand; a backup; a restore drill; the restored database, with the orders made after the backup, taking over; a purchase in every check. An upload through the admin in a browser passed too. Not covered: `provision.sh`, public certificates, the registry and the workflow, which need the server; the images were put together from local builds, and Grafana was left out, for lack of disk space. `rehearsal.yml` builds the real images and includes Grafana.
- **Deviation: a slot instead of a rolling update.** The release starts beside the live one and the edge moves to it, so no storefront talks to an API of another release and a failed release is never seen unless it fails the check after the switch.
- **Deviation: no CDN and no secret manager.** Neither may be a hosted service. The admin's image serves its static files with the headers a CDN needs, and `/config.js` carries the settings of the environment; secrets are made on the server and stay in files only root reads.
- **Certificates of stores** are made on their first visit, for stores that exist only. A rehearsal found that any name got one, which would have let a stranger use up the authority's weekly limit; fixed, and part of the rehearsal now.
- **The storefront's limit per shopper**, carried in from P3-WP9 and P4-WP12: the storefront names the shopper's address with every cart, checkout and order request; the API counts them per store and address, and attempts to pay or to order in a stricter bucket besides ([API design §8](../architecture/04-api-design.md#8-rate-limiting)). A shopper over the limit reads so at the checkout. For the live site it needs `TRUST_PROXY_HOPS=1` on the storefront.
- **Monitoring** evaluates `infra/alerts/`, with new rules for the server, the queues, the search index and the backups.

**Follow-ups:**

- After the first deployment: `pnpm load:checkout` at 500 a minute and the storefront's load baseline against staging; the first restore drill there; then Verify and the M1 gate.
- Error tracking (M1, infrastructure §14) needs a Sentry-compatible tracker: `ERROR_TRACKING_DSN` in `site.env`.
- A bot challenge, the hosted breached-password check and a CDN wait for a hosted service to be allowed.
- The ruleset on GitHub must be imported again: the required checks now include `Container image (admin)`.
- Old images stay in the registry until somebody deletes them.

---

## Phase 1 — Identity, tenancy and admin shell

Goal: merchants sign up, create stores and invite staff; isolation between stores is proven by tests.

### P1-WP1 — Identity core

**Covers:** IDN-001, IDN-002, IDN-003, IDN-006 · **Depends on:** P0 · **Spec:** [Security §5][sec] · [API design §10.1][api]

- [x] P1.1.1 — Schema: `users`, `sessions`, `auth_tokens`
- [x] P1.1.2 — Sign-up with email verification; sign-in and sign-out; `__Host-` session cookie; rotation and timeouts as specified
- [x] P1.1.3 — Password policy, Argon2id hashing, and a breached-password check behind a port
- [x] P1.1.4 — Password reset; list and revoke sessions; revoke all sessions on reset
- [x] P1.1.5 — Abuse controls: rate limits per IP and per account, progressive delay, bot-challenge port (no-op adapter locally), uniform responses
- [x] P1.1.6 — `EmailProvider` port with an SMTP adapter (Mailpit locally); base email layout; verification and reset emails
- [x] P1.1.7 — Tests: token and session logic, complete flows, and enumeration, replay and fixation cases
- [x] Verify — end to end: sign up, verify, sign in, reset the password; the rate limit triggers at its threshold

Notes: Completed 2026-11-22 on Windows 10 (Node 26.7.0, pnpm 12.21.0) with the services of `pnpm infra:up`; not run on Linux, which this Verify step does not require. The admin's screens for these flows are P1.8.1, so Verify ran against the API. Verify:

- `identity.int.test.ts` (8 tests) runs the flows over HTTP against PostgreSQL and Valkey in containers, with account emails going through the `email` queue to a real worker whose email provider records:
  - sign-up, then the emailed link verifies the address once and its replay gets `invalid_token`;
  - sign-in sets `__Host-sb_session` (`Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`), and the session list shows it as current;
  - the database holds only SHA-256 hashes of the cookie and link tokens;
  - a taken email gets the same 202 and its owner an "already have an account" email;
  - an unknown email and a wrong password get the same 401 and message;
  - two concurrent resets with one link give one 204 and one 422; the reset ends the earlier session, and only the new password works;
  - the sixth sign-in attempt within a minute from one IP gets 429 with `Retry-After`.
- A live run against `pnpm dev`'s API and worker, with the emails read from Mailpit:
  - signup 202, a real verification email (HTML and text) with a 43-character token, verify 204, again 422 `invalid_token`;
  - wrong password and unknown email both 401 "The email address or password is incorrect.";
  - login 200; forgot 202, the reset email, reset 204; the old password 401, the new one 200;
  - six resends 202 202 202 202 202 429 with `Retry-After: 60`.

  Windows PowerShell's `Invoke-WebRequest` drops a hand-set `Cookie` header, so the cookie routes were checked with `curl.exe`: the session list answered 200 with the current session, its IP and its user agent.
- Unit tests:
  - `@sb/api` has 203, including 87 of the identity module: domain, use cases against in-memory adapters (enumeration, replay, fixation, idle and absolute expiry, progressive delay, challenge, rehash) and the HTTP layer. Coverage is 84% of functions and 89% of lines.
  - `@sb/contracts` has 66, `@sb/db` 51 and `@sb/core` 148.
- Repository checks:
  - These pass: `pnpm typecheck`, `pnpm test` (every package at or above its floors), `pnpm test:integration` (51), `pnpm build`, `pnpm openapi` (now with `auth.json`), `pnpm api:diff` ("auth: new surface"; system: no breaking change), `security:licenses` (758 packages), `security:audit` (no blocking advisory), `security:secrets` (14 commits, no leak) and `security:code` (Semgrep, 206 rules). Semgrep's one finding was a false positive: a hard-coded password rule matched `BREACHED_PASSWORD`, the input the fake checker reports as breached. It is suppressed on its line with the reason.
  - `pnpm lint` passes except Prettier's check of `.vscode/settings.json`, an untracked editor file that is not part of the repository.
  - `pnpm test:e2e` was not run: nothing in the admin or the storefront changed.

Decisions and findings ([tech stack §3.12][stack]):

- Argon2id comes from `node:crypto` (19 MiB, 3 passes, 1 lane, about 100 ms), stored as a PHC string and rehashed at sign-in when the parameters rise. An unknown email is checked against a decoy hash, so the time taken does not reveal accounts.
- Sign-up, resend and forgot-password answer 202 whatever the address. The API enqueues only the kind of email and the account; the worker creates the token, so no secret passes through Valkey. Links carry the token in the URL fragment and retire the earlier links of their kind.
- Attempts are counted in Valkey under hashed keys (no email or IP stored), and in the process while Valkey is unreachable (system architecture §15). The delay starts at the second failure (0.5 s, doubling to 8 s), and the bot challenge (issue `challenge_required` on `challengeToken`) at the third.
- New settings: `ADMIN_URL`, `SMTP_URL`, `EMAIL_FROM` (required outside development and test), and `TRUST_PROXY_HOPS` for per-IP limits behind a proxy. `Retry-After` is set on every `rate_limited` problem.
- The `EmailProvider` port and its SMTP adapter are in the runtime, and the base layout is in `runtime/email/layout.ts`. The identity module renders its emails from `email.*` in `@sb/i18n`; notifications (P4-WP10) adds templates and a delivery log on top. New dependencies: `nodemailer` (MIT-0, now an allowed license) and `intl-messageformat`.
- A password reset also marks the address verified, since following the link proves it. `DELETE /auth/v1/sessions` ends the caller's other sessions and keeps the current one.

Deviations:

- Following the decision of 2026-11-22 (P0-WP8), the breached-password check is an offline list of common passwords and the bot challenge accepts every response. The k-anonymity range API and a challenge widget remain adapters to add (system architecture §13 updated).
- The columns for MFA and impersonation (`mfa_enabled`, `mfa_verified_at`, `impersonator_staff_id`) arrive with P7 (data model §3 updated).
- The session prefix `ses` is new (data model §2).
- An existing test of graceful shutdown waited a fixed 100 ms for its request and failed once under the load of the full run; it now waits until the handler has started (testing strategy §9).

Follow-ups:

- P1-WP5: record sign-in, sign-out, failed sign-ins and password changes in the audit log (security §11); delete merchant sessions 30 days after expiry and used or expired emailed tokens (security §9; their retention period is to be recorded there).
- P1.6.2: cross-origin allow-list and request-forgery protection for the Auth API, which the admin calls with its session cookie.
- P1.3.1: the tenant interceptor authenticates through the identity module's `AuthenticateSession`, which `index.ts` is to export.
- P1.8.1: the admin pages `/verify-email`, `/reset-password` and `/sign-in` that the emails link to, reading the token from the fragment.
- P0-WP8: a hosted breached-password check, a bot-challenge widget and a transactional email provider, with `TRUST_PROXY_HOPS` set for the load balancer.

### P1-WP2 — Organizations and stores

**Covers:** TEN-001, TEN-002, TEN-003, TEN-006, DOM-001 · **Depends on:** P1-WP1 · **Spec:** [Data model §3][data] · [Architecture §7][arch]

- [x] P1.2.1 — Schema: `organizations`, `organization_members`, `stores`, `store_members`, `roles`, `domains`, `tenant.store_settings`, `tenant.store_counters`
- [x] P1.2.2 — Sign-up creates the organization and the owner membership in the same transaction
- [x] P1.2.3 — Create store: handle validation (format, length, reserved words, uniqueness), country, currency, time zone, language; status `trial`; platform domain row
- [x] P1.2.4 — Provisioning pipeline: idempotent and step-based, extended by later phases (settings row, counters); emits `store.created`
- [x] P1.2.5 — Store lifecycle state machine with guarded transitions and `store.status_changed`
- [x] P1.2.6 — Admin API: organizations; list and create stores; read and update a store
- [x] Verify — integration tests cover creation, handle collisions, reserved handles, provisioning idempotency and every lifecycle transition

Notes: Completed 2026-11-22 on Windows 10 (Node 26.7.0, pnpm 12.21.0) with PostgreSQL and Valkey in containers; not run on Linux, which this Verify step does not require. Verify: `tenancy.int.test.ts` (9 tests) runs over HTTP against PostgreSQL and Valkey:

- Sign-up creates the organization, owned by the new user, in its transaction.
- Creating a store answers 201 with a `trial` store at `<handle>.stores.localhost`. The system role then finds one settings row, two counters and one `store.created` in the outbox, while the runtime role sees none of the store's rows outside its transaction.
- Two concurrent creations with one handle give one 201 and one 409, and the same handle in capitals 409.
- `admin` is refused as `reserved`, and `lamp--shop` with an unknown time zone gets both issues at once.
- Strangers get 404 for another merchant's organization and store, and no session gets 401.
- Provisioning run twice more adds nothing, and `store.created` stays single.
- All 13 allowed transitions, walked in five stores, persist the status and `closed_at` and write one `store.status_changed` each; a refused transition answers `conflict` and writes nothing.
- Owners update the organization and the store.

Checks:

- These pass: `pnpm typecheck`, `pnpm test` (`@sb/api` 234, `@sb/db` 56, `@sb/contracts` 66; every package at or above its floors, `@sb/api` at 82% of functions), `pnpm test:integration` (60), `lint:deps`, `lint:unused`, ESLint, the migration lint, `pnpm build`, `pnpm openapi` (now with `admin.json`), `pnpm api:diff` ("admin: new surface"; no breaking change), `security:secrets` (17 commits, no leak) and `security:code` (Semgrep, 206 rules on 267 files, no finding).
- Prettier's check fails only on the untracked `.vscode/settings.json`.
- One full run of `pnpm test` failed in `@sb/admin`, untouched by this work package; two later runs, and the admin's tests alone, passed. Its output was not kept: see the follow-up.

Decisions (system architecture §7.7, data model §3 updated):

- Handles are 3–40 lowercase letters, digits and single hyphens, starting with a letter, unique without case, with a list of reserved names. The country must be a real ISO 3166-1 region (checked through `Intl.DisplayNames`), the currency ISO 4217, the time zone known to `Intl` (aliases included) and the language BCP 47.
- Lifecycle: trial → active, past due, suspended or closed; active → past due, suspended or closed; past due → active, suspended or closed; suspended → active or closed; closed → active within 30 days of closing. In P1 nothing calls the transitions over HTTP: billing (P7), platform staff and store closure (P7) will.
- Identity exports `AccountCreationHooks`, which the tenancy module joins, so the organization and its owner are written in sign-up's transaction without identity importing tenancy. A `ControlTransaction` type in the runtime lets a module pass its control-plane transaction to another.
- Creating a store commits its registry row and platform domain first, then runs provisioning in the store's tenant transactions. A failed step leaves the store unprovisioned (`provisioned_at` empty) for the idempotent pipeline to finish; `store.created` is written only when the last step has run.
- Events are written to `platform.outbox_events` by a runtime helper in the transaction of the change; the relay that publishes them is P1-WP5.
- New: `stores.provisioned_at` and `status_changed_at`, `STORES_DOMAIN` for the API, the `domains` module with `PlatformDomains`, `tenantTable` moved to `tenant-table.ts` to break a dependency cycle (`tenant.ts` re-exports it), and the first order number 1001.
- Access in P1-WP2: members of an organization read it and its stores, and owners and admins change them. The tenant interceptor (P1.3.1) and the permission catalog (P1.4.2) replace these checks.

Deviations:

- `GET /organizations/{orgId}/members` (API design §10.2) is left to P1.4.4, with member management.
- The worker's integration test now empties the `email` queue first: another test file's sign-ups leave account emails there, which the worker would otherwise send in its run.

Follow-ups:

- P1.3.1: authorization of `/stores/{storeId}` routes moves into the tenant interceptor.
- P1.4.1: system roles are seeded into `roles`.
- P1.4.4: the members list.
- P1-WP5: the outbox relay publishes `store.created` and `store.status_changed`.
- P1-WP7: the plan limit on stores per organization (TEN-003).
- P3.4.1: host-to-store resolution reads `domains`.
- Testing strategy §9: catch and diagnose the intermittent `@sb/admin` failure.

### P1-WP3 — Tenant context and isolation

**Covers:** TEN-004 · **Depends on:** P1-WP2 · **Spec:** [Architecture §7][arch] · [Data model §1.3][data] · [Testing §5.1][test]

- [x] P1.3.1 — Tenant interceptor: resolve `{storeId}`, check membership, build `StoreContext`, run the request inside `withStore`
- [x] P1.3.2 — Repository base that can only be constructed from the tenant transaction
- [x] P1.3.3 — Tenant context for jobs: `storeId` in the job envelope, restored by a worker base class
- [x] P1.3.4 — Isolation harness: two-store fixture; cases generated from contracts for every tenant route; completeness gate
- [x] P1.3.5 — Database-layer proof: with the application filter removed, row-level security still blocks access
- [x] P1.3.6 — Resources of another store answer `404`, never a detailed `403`
- [x] Verify — the isolation suite passes, and fails the build when a new tenant route is not covered

Notes: Completed 2026-11-22 on Windows 10 (Node 26.7.0, pnpm 12.21.0) with PostgreSQL and Valkey in containers; not run on Linux, which this Verify step does not require. Verify:

- `isolation.int.test.ts` (9 tests) passes. For `getStore` and `updateStore`, the two routes of a store so far, the attacker gets `404` on the victim's store, `401` without a session, and no identifier, handle, name or email of the victim in any response; the victim's own requests are neither `401` nor `404`. An unknown store and another merchant's answer the same problem. The completeness test confirms both routes were exercised.
- The suite was checked against two temporary changes, both reverted. A `StoreAccess` that admitted strangers failed 4 of its tests, with the victim's data in the attacker's responses. A store route `/admin/v1/stores/{storeId}/things/{thingId}` added to the contracts failed `pnpm test` with "the two-store fixture has no {thingId}".
- Database layer: inside the attacker's unit of work, a repository of `tenant.store_counters` with its store filter removed lists only the attacker's rows, finds none of the victim's by identifier and updates none of them; inserting a row of the victim's store fails with `42501`. A tenant job that lists counters without the filter sees only the store of its envelope, and `enqueueTenantJob` writes the store of the open unit.

Checks:

- These pass: `pnpm typecheck`; `pnpm test` (`@sb/api` 255 tests at 88.7% of lines and 82.5% of functions, `@sb/contracts` 69, `@sb/api-client` 15, every package at or above its floors); `pnpm test:integration` (71: api 42, db 24, testing 5); ESLint, `lint:deps`, `lint:unused`; `pnpm build`; `pnpm openapi`; `pnpm api:diff HEAD` (no change to any document).
- Prettier's check fails only on the untracked `.vscode/settings.json`, as in P1-WP2.
- On commit `c052d37`: `security:secrets` (19 commits, no leak) and `security:code` (Semgrep, 206 rules on 272 files, no finding).

Decisions (system architecture §7.2 and §7.3, testing strategy §5.1 and the tenancy README updated):

- The tenant interceptor is part of the `EndpointInterceptor`, so its order relative to contract validation is fixed. For a route of a store it checks the session and the membership before validating the input, so a stranger learns nothing, not even validation messages. A malformed store identifier is `404`.
- The runtime cannot import modules, so it defines the `StoreAccess` port and `StoreContext` (`runtime/tenant/store-context.ts`); the tenancy module provides `STORE_ACCESS`. A user enters a store through its organization (any role) or through `store_members`. The context holds the store and the actor (user, job or system task); permissions arrive with P1-WP4 and entitlements with P1-WP7.
- `defineRoute` refuses a route of a store that does not declare `401` and `404`. `storeScopeOf` in the contracts tells routes of a store (`store-path`) and the Storefront API (`storefront`) apart.
- The unit of work runs a `StoreContext`. Its transaction is reachable only through `TenantRepository`, built from the opaque `UnitOfWork.scope`, which filters with `ofStore`. Control-plane work inside a store request joins the unit's transaction (`controlTransaction()`), so a request holds one connection. Provisioning writes through `StoreDefaults`, a `TenantRepository`.
- `GetStore` and `UpdateStore` no longer check membership; the interceptor has. `UpdateStore` takes the caller's organization role, and members of the store alone cannot change it until permissions exist.
- Tenant jobs: `defineTenantJob` wraps the job's data in an envelope `{ storeId, data }`, `enqueueTenantJob` takes the store from the open unit, and `TenantJobProcessor` runs the job in a unit of work of the envelope's store, with the job as the actor.

Deviations:

- The fixture has one owner per store and no further staff: invitations and staff arrive with P1-WP4, whose matrix test extends it. Store resources beyond the store itself, and with them the `query` and `body` channels the generator supports, arrive with the first routes that take such identifiers.
- Cache keys, search, exports and emails have no store data yet; their leakage tests arrive with them (testing strategy §5.1).
- An ESLint rule restricting `withStore` and `TenantTransaction` in `src/modules/**` was not added: the config-protection hook refuses any change to `eslint.config.js`. The opaque scope still keeps modules from obtaining a tenant transaction through the runtime.
- Store fixtures in the tests of `@sb/contracts`, `@sb/api-client` and the route check now declare `401` and `404`, as the new rule requires.

Follow-ups:

- P1-WP4: permissions in `StoreContext`; the role × endpoint matrix reuses the two-store fixture.
- P3: Storefront API routes fail the completeness gate until the suite covers them (host and publishable-key resolution).
- Decide whether to allow the `withStore` lint rule (see the deviations).

### P1-WP4 — Roles, permissions and staff

**Covers:** IDN-004, IDN-005 · **Depends on:** P1-WP3 · **Spec:** [API design §5][api] · [Testing §5.5][test]

- [x] P1.4.1 — Permission catalog in contracts; system roles and staff presets seeded
- [x] P1.4.2 — A permission declared on every admin route through its contract; build check for missing permissions (default deny)
- [x] P1.4.3 — Invitations: create, resend, revoke, accept (new and existing users), expiry
- [x] P1.4.4 — Members: list, change role, remove; the last owner cannot be removed
- [x] P1.4.5 — `GET /admin/v1/me` with memberships and effective permissions
- [x] Verify — the role × endpoint matrix test passes

Notes: Completed 2026-12-07 on Linux (Node 26.13.1, pnpm 12.21.0) with PostgreSQL and Valkey in containers, in a working copy that is not a Git repository. Verify:

- `src/authorization.int.test.ts` (74 tests) passes: the 10 routes of a store so far (`getStore`, `updateStore` and the eight staff routes) × the 7 roles, each person joined through a real invitation and email, plus the completeness gate, `GET /me` reporting exactly each role's permissions, and staff kept out of the organization's routes (`403`). Of the 70 cells, the 45 where the role lacks the permission answer `403 forbidden` with `meta.permission` and nothing of the store; the 25 others get past authorization.
- The matrix was checked against a temporary change, reverted: with `permits()` admitting any user, 46 of its 74 tests failed (the 45 refused cells and the completeness gate).

Checks:

- These pass: `pnpm typecheck`; `pnpm lint` (ESLint, Prettier, dependency-cruiser, knip); `pnpm test` (`@sb/api` 308 tests at 88.3% of lines and 82.2% of functions, `@sb/contracts` 84, `@sb/db` 57, every package at or above its floors in `pnpm coverage:report`); `pnpm test:integration` (161: api 132, db 24, testing 5); `pnpm build`; `pnpm openapi` (`x-permission` on every admin operation); `pnpm check:budgets` (167.8 kB of 300 kB); `pnpm security:licenses`.
- `pnpm lint:unused` needs `KNIP_DISABLE_RAW_TRANSFER=1` on this 3.8 GB machine: otherwise oxc-parser fails to allocate its transfer buffer before knip checks anything.
- `pnpm security:audit` fails on new advisories (one critical, two high) against `cross-spawn` 7.0.6, already in the lockfile; this work package changed no manifest. It needs its own change.
- Not run: `pnpm api:diff`, `security:secrets` (both need Git history), `security:code`, `security:workflows`, `pnpm test:e2e`. `pnpm install` fails only at the Git hooks (`lefthook install`, no `.git`).

Decisions (API design §5, §10.1, §10.2, system architecture §7.2 and §7.3, data model §3, security §5.1, testing strategy §5.5 and the tenancy and identity READMEs updated):

- Access is a union: an organization's owner is an Owner and its admin an Admin of every store of it; an organization `member` enters only stores where they have a `store_members` row (before, any organization member entered every store). Permissions are the union of both roles. The creator of a store becomes its Owner member, and migration `0004` gives existing stores theirs; every store keeps one Owner member (last-owner rule, under a row lock so two Owners stepping down at once leave one).
- The catalog adds `store:transfer` and `store:close`, which only Owners hold; giving or taking the Owner role, or inviting an Owner, needs `store:transfer`. Admin routes outside every store declare the pseudo-permission `account`.
- The interceptor answers `403 forbidden` (with `meta.permission`) to a member without the route's permission, after the session and membership checks and before validating the input; `UpdateStore` no longer checks a role itself.
- Invitations: `platform.invitations`, one open per address and store, 7 days, bound to the email. The worker creates the token (only its hash stored) and sends; the API enqueues after its unit of work commits (`UnitOfWork.afterCommit`), so the worker never misses the row. Resending replaces the token and renews the expiry. Accepting needs a session for the invited address, or creates a verified account with no organization of its own; the person joins the organization as `member`. Removing a member who is in no other store of the organization removes their organization membership.
- Identity offers `IdentityAccounts` (profiles, and the account of an invited person) to the tenancy module; its store joins the request's unit of work. `RandomSecretTokens` moved from identity to `runtime/security`, shared by both modules.
- The isolation fixture now also provides a member (`userId`) and an open invitation (`invitationId`) of each store.

Deviations:

- The Auth routes are `POST /auth/v1/invitations/preview` and `POST /auth/v1/invitations/accept` with the token in the body, not `GET /invitations/{token}` and `POST /invitations/{token}/accept`, so the token reaches no access log.
- `POST /stores/{storeId}/invitations/{id}/resend` was added; `POST /stores/{storeId}/members` was not: people join a store only through invitations (IDN-004).
- Store-specific custom roles have a place in `roles` (`store_id`), but no routes create them yet; nothing in P1 asks for them.
- Entitlements in `GET /me` arrive with P1-WP7.

Follow-ups:

- P1-WP5: audit records for membership, role and invitation changes (security §12).
- P1.8.1: the admin's `/accept-invitation` page, which the emails link to, and the staff screens.
- Upgrade `cross-spawn` past the advisories that fail `pnpm security:audit`.

### P1-WP5 — Audit log and event infrastructure

**Covers:** IDN-007 · **Depends on:** P1-WP3 · **Spec:** [Architecture §10][arch] · [Security §12][sec] · [API design §11][api]

- [x] P1.5.1 — `tenant.audit_logs` and `platform.audit_logs`: monthly partitions; insert and read only for the runtime role; audit service and route annotation
- [x] P1.5.2 — Event contracts: envelope and versioned payload schemas in `packages/contracts/events`
- [x] P1.5.3 — Outbox relay: `SKIP LOCKED` polling, publication to subscriber queues, ordering per aggregate, lag metric
- [x] P1.5.4 — Subscriber registration; idempotent consumers through `processed_events`; retry, backoff and dead-letter queue; an inspection command
- [x] Verify — crash and retry tests: an event is processed exactly once per consumer for a committed change, and never for a rolled-back one

Notes: Completed 2026-12-08 on Linux, with Docker for the test containers.

Verify: `apps/api/src/runtime/events/events.int.test.ts` runs the worker module against PostgreSQL and Valkey in containers. Two test subscribers write a ledger in the transaction of their handling. It shows the following, all passing:

- A committed event is processed exactly once per consumer.
- A rolled-back change leaves no event, so nothing is published or processed.
- A relay that crashed after claiming: the events are published by another relay once its lease runs out, and the crashed relay's late mark changes nothing.
- A relay that crashed after publishing but before marking: the events are published again, and a further copy under another job identifier is also processed once.
- A consumer failing twice after writing is retried and leaves one ledger row.
- A consumer that keeps failing ends as a dead letter, and `retry` delivers it.
- An aggregate's two events reach each consumer in order even when the first is retried.
- The lag gauge, the status of `pnpm events`, and the worker's own relay loop work.
- The partition job adds the thirteenth month to the three partitioned tables, and nothing on a second run.

Results:

- `pnpm lint` (with `KNIP_DISABLE_RAW_TRANSFER=1` on this machine), `pnpm typecheck`, `pnpm test` (API 357, contracts 94, db 58, and every other package), `pnpm coverage:report` (API 85.35% lines, 81.74% branches, 80.11% functions, 84.44% statements), `pnpm test:integration` (harness 5, database 43, API 158), `pnpm build` and `pnpm openapi` pass.
- Not run: `pnpm events` against the local services (no `pnpm infra:up` here; its commands have unit tests, and its status query an integration test); `pnpm api:diff` (needs Git); `pnpm security:audit` (still fails on the `cross-spawn` advisories noted under P1-WP4).

Decisions (system architecture §10, data model §1.3, §1.5, §3 and §9, API design §5 and §11, security §9 and §12, engineering standards §4.2, testing strategy §3 and §5.5, and the API, identity, tenancy, contracts and database READMEs updated):

- Audit:
  - Every changing Admin API route declares `audit` in its contract (`x-audit` in OpenAPI), and `defineRoute` refuses one without it.
  - The interceptor records a store route's entry in the request's unit of work after the handler succeeded. Handlers add to the summary with `noteAudit`.
  - Account-level changes (`organization.updated`, `store.created`), invitation acceptance and the identity events (signed in, sign-in failed, signed out, session revoked, other sessions revoked, password reset) are recorded by their use cases in `platform.audit_logs`, in the transaction of the change.
  - The request's address and user agent travel in their own async context, never in the logged correlation.
  - `src/audit.int.test.ts` calls every audited route and checks its entry, with a completeness gate.
- Partitioned tenant tables are keyed `(store_id, id, <partition key>)`; the lint and the database check accept that form.
  - `platform.create_monthly_partitions` now revokes `sb_runtime`'s privileges on each new partition, and gives a tenant partition forced row-level security and the store policy.
  - The audit tables are append-only for the runtime role.
- Relay and ordering:
  - The relay never holds a transaction across a call to Valkey: claim with a 30 s lease, then publish, then mark.
  - Ordering per aggregate: only an aggregate's oldest unpublished event is claimable, and each delivery names the event it must follow (`after`, from the new `platform.outbox_streams`). It waits for that event without spending attempts (`JobContext.retryLater`).
  - Outbox rows gained `actor_type`, `actor_id`, `claimed_until` and `published_to`.
- Dead letters, schedules and the system role:
  - Dead letters are a `dead-letter` queue that nothing consumes; `pnpm events` lists, retries and discards them.
  - Scheduled jobs declare a cron `schedule` and are registered by every worker with BullMQ job schedulers. The first are `scheduled.partitions` (as `sb_system`, from `apps/api/src/system/`, with the new `SYSTEM_DATABASE_URL`, which the worker requires) and `scheduled.identity_cleanup`.
- Retention: ended sessions are deleted 30 days after they end, and spent emailed tokens a day after (security §9). The runtime role gained `DELETE` on `sessions` and `auth_tokens`.
- Event contracts:
  - The contracts live in `packages/contracts/src/events` (`defineEvent`, `eventEnvelopeSchema`, `EVENT_CATALOG`).
  - `recordEvent` checks the data against its contract, and the delivery checks the whole envelope again.
  - `store.created` and `store.status_changed` now carry TypeIDs and the system as actor.

Deviations:

- There is no `events` subscriber yet: the registry is empty until the first consuming module (search, cache, notifications). So the relay publishes `store.created` and `store.status_changed` to nobody and marks them published.
- The sample queue's processor left the worker, which no longer consumes `sample`. Its echo job moved to `src/test-support/` for the worker's tests.
- The new audit-log, events, dead-letter and system migration work went into `0005`, including the later `DELETE` grant, because `0005` had only run in test containers.
- Outbox rows recorded before `0005` with UUID payloads would fail the delivery's contract check; only local development databases can hold such rows.
- Two adapters of real connections joined the API's coverage exclusions, under the existing rule for such adapters: `runtime/events/delivery-store.ts` and `system/system.module.ts`. The integration tests cover both. The delivery decisions, the relay loop, the delivery planning and the schedule registration were moved out of the adapters and have unit tests.

Follow-ups:

- P7.5.5: the admin's audit-log screen (IDN-008) reads `tenant.audit_logs`, through a read route with the `audit:read` permission; P7.5.4's sign-in history reads the identity entries of `platform.audit_logs`.
- P7.6.3: the retention jobs drop old partitions of the audit logs and the outbox (security §9).
- P7.7.6: alerts on the `dead-letter` queue's size and on `sb.outbox.lag`.
- The coverage report's `include: ['src']` also picks up the modules' README files and prints parse errors for them. This is harmless, and it predates this work.

### P1-WP6 — API platform concerns

**Covers:** API-001, API-003 · **Depends on:** P1-WP3 · **Spec:** [API design §6–9][api] · [Security §6][sec]

- [x] P1.6.1 — Rate limiting in Valkey per IP, session and store, with `RateLimit-*` and `Retry-After` headers
- [x] P1.6.2 — Security headers; cross-origin allow-list; request-forgery protection (origin check plus custom header)
- [x] P1.6.3 — `Idempotency-Key` handling: stored result, replay, conflict on payload mismatch
- [x] P1.6.4 — List helpers: cursor pagination, filters, sorting, expansion, and the standard envelope
- [x] P1.6.5 — Optimistic-concurrency helper: `ETag`, `If-Match`, `412` with the current state
- [x] P1.6.6 — Contract tests: responses validated against contracts; OpenAPI breaking-change diff in CI
- [x] Verify — contract tests pass; a simulated breaking change fails the diff

Notes: Completed 2026-12-08 on Linux, with Docker for the test containers and oasdiff.

- Rate limits (API design §8):
  - Token buckets in Valkey, one Lua script per request, under hashed keys `ratelimit:<surface>:<sha256>`.
  - The client is the session when a cookie carries one, otherwise the IP address; a route under `/stores/{storeId}` has a bucket per store and client.
  - The Auth API now also has a general bucket (20/s, burst 40, as the Admin API), besides the identity module's attempt limits.
  - System routes are not limited.
  - When Valkey fails, each process falls back to its own buckets, logged once a minute (`http.rate_limited_in_process`).
- Browser rules (security §6.2–6.3):
  - Every API response sends HSTS, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, `X-Frame-Options: DENY` and `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`. The `/reference` page drops the policy.
  - CORS allows only the origin of `ADMIN_URL`, with credentials, on every surface but the storefront (P3). One `OPTIONS` route answers preflights; the start-up route check ignores it.
  - Every request other than `GET` to the Auth and Admin APIs needs the admin's `Origin` and a non-empty `X-Requested-With`, with or without a cookie, which also prevents forged sign-in; otherwise `403 forbidden`. API tokens (P8) will be exempt. The header is described in the surface descriptions, not as an OpenAPI parameter, which oasdiff would report as a breaking change.
- Idempotency keys (API design §6.2):
  - They apply to the `POST` routes of the Admin and Storefront APIs: optional, or `idempotency: 'required'` in the contract (`400` without the key). The Auth API takes none, because its responses set cookies.
  - The scope is surface, operation, store and user, or the session's hash for an account route.
  - A claim is a committed upsert that takes over expired records and claims abandoned for more than two minutes.
  - Only successful responses are stored. For a store route the response is stored in the unit of work, so it commits with the change; an account route stores it just after, which leaves a crash window in which a retry repeats the change.
  - A failed request releases its claim. A retry while the first request runs gets `409 conflict`. Replays carry `Idempotent-Replayed: true`.
  - The new nightly job `scheduled.idempotency_cleanup` (03:50) deletes expired keys.
- Concurrency (API design §6.2):
  - `versioned: true` on a contract gives the success response an `ETag` from `version`. Its `PATCH`, `PUT` and `DELETE` require `If-Match`, and must declare `412: versionConflictOf(Resource)`.
  - The handler gets `expectedVersion` and calls `versionConflict(current)`; the 412 carries `current`, serialized through the contract, and its `ETag`.
  - New error code `precondition_required` (428) for a missing `If-Match`; a malformed one answers `400 bad_request` (API design §7).
  - No existing resource is versioned yet: the catalog (P2) is the first. The pipeline is tested with fixture routes.
- Lists (API design §6.1):
  - `packages/contracts/src/list.ts` provides `listOf`, a shared `PageInfo`, `pageQuery`, `sortParam`, `expandParam`, `rangeFilter` and `searchParam`.
  - The API adds `runtime/http/pagination.ts` (opaque cursors bound to their sort, `422 invalid_cursor` otherwise; `pageOf`) and `runtime/database/keyset.ts`.
  - `listInvitations` is the first paginated route, newest first on `(created_at, id)`. The other lists keep their fixed bounds until their screens need pages; their responses have the same envelope.
- Contracts and tests:
  - `pipelineStatusesOf` lists the problems the request pipeline may answer on any route (`400`, `403`, `404`, `409`, `413`, `415`, `428`, `429`, `500`, as they apply). The OpenAPI documents add them as `Problem` responses, and the contract check accepts them.
  - `checkResponse` (`@sb/contracts`) checks a response against its route: a declared status with a body that matches its schema exactly (an undeclared field is a leak), or a pipeline problem, and the `ETag` of a versioned resource.
  - Every response the API's integration tests receive goes through it (`apps/api/test/contract-check.ts`). Their changes carry the admin's `Origin` and `X-Requested-With` (`test/browser.ts`).
  - The typed client sends `X-Requested-With`, `Idempotency-Key` (`idempotencyKey`) and `If-Match` (`expectedVersion`), takes `credentials`, and exposes the current state of a 412 as `ApiError.current`.
  - The OpenAPI diff in CI (`pnpm api:diff`, from P0-WP6) was already in place. This work package made the new documents compatible with it, and the gate now reports a value added to a response enumeration as a warning (see Verify).
- Other changes: `oncePerMinute` moved from the identity module to `runtime/logging/throttled-report.ts`. `apps/api` gained `fast-check` as a development dependency.

Verify (2026-12-08):

- The contract tests pass: all 11 integration files of the API (169 tests), with every response checked against its contract. A throwaway test confirmed that the check rejects a leaked field and an undeclared status.
- First run of `pnpm api:diff`, in a scratch Git copy (the folder is not a Git repository), against a commit of the tree from before this work package: 109 errors, every one `response-property-enum-value-added` for the new error code `precondition_required` in the `code` enum of the `Problem` responses. API design §9 counts new enumeration values as additive, so the gate contradicted the specification.
- Decision of the owner (2026-12-08): the gate downgrades that one oasdiff check to a warning. `CONTRACT_DIFF_POLICY` in `tools/ci/src/policy.ts` lists it with its reason. `pnpm api:diff` writes the policy as oasdiff's `--severity-levels` file, and keeps `--fail-on ERR` for every other check. The alternatives were to drop `precondition_required` (answer `400` for a missing `If-Match`) or to declare the code as `x-extensible-enum`, which itself fails the gate once.
- Second run, in a scratch Git copy whose base commit is the current tree without `precondition_required` in `ERROR_CODES` (`@sb/core`): exit code 0. All three surfaces report no breaking change, and the 233 enum findings show as warnings (admin 130, system 97, auth 6).
- Simulated breaking change: removing `hasMore` from `PageInfo` on top of that fails as it should, with 7 `response-required-property-removed` errors (admin 6, auth 1) and exit code 1.
- Other gates on 2026-12-08: `pnpm lint`, `typecheck`, `test`, `coverage:report` (`@sb/api` 85.75% lines), `build`, `check:budgets` (admin 168.7 kB of 300 kB) and `openapi` pass. After the gate change, `pnpm lint`, `typecheck` and `@sb/ci`'s tests (97, with coverage floors) pass again. Not run: `test:e2e`, the `security:*` gates.

Follow-ups:

- P0.8.3: the admin's run-time API address for cross-origin calls; the API's side (CORS with credentials, `credentials: 'include'` in the client) is in place.
- P3: the Storefront API's CORS (publishable keys, stores' own origins) and its per-store rate-limit subject.
- P8: API tokens skip the request-forgery check.

### P1-WP7 — Entitlements and feature flags

**Covers:** PLT-005, BIL-001 · **Depends on:** P1-WP2 · **Spec:** [Product vision §9][vision] · [Architecture §14][arch]

- [x] P1.7.1 — Schema: `plans` (development plans seeded), `subscriptions` (every store trialing), `entitlement_overrides`
- [x] P1.7.2 — Typed entitlement keys in contracts; `EntitlementsService` with `has`, `limit` and `assertWithinLimit`; cached with invalidation
- [x] P1.7.3 — Feature flags through the OpenFeature API with a database-backed provider: per store, percentage, staff-only
- [x] P1.7.4 — Entitlements and flags included in `GET /me`
- [x] Verify — limit checks are unit-tested; a flag changes behavior without a deployment

Notes: Completed 2026-12-08 on Linux, with Docker for the test containers.

- Modules (system architecture §6.1): `billing` owns plans, subscriptions, overrides and `EntitlementsService`; `platform` owns the flags and `platform_staff`.
- Schema (migration `0006`, data model §3):
  - `plans`, `subscriptions`, `entitlement_overrides`, `feature_flags` and `platform_staff`.
  - `platform_staff` was planned for P1-WP9; it arrived here because staff-only flags read it.
  - `sb_runtime` reads plans and staff, and writes subscriptions, overrides and flags.
- Development plans, placeholders until decision D5 (P7):
  - Starter, Growth, Pro and Enterprise (hidden, unlimited), in USD.
  - Every store trials on the latest `growth` plan for 14 days (`TRIAL_PLAN_CODE`, `TRIAL_DAYS`). The subscription is written in the transaction that creates the store, and the migration gave existing stores theirs.
- Entitlements (product vision §9):
  - The vocabulary is `Entitlements` in `@sb/contracts`; a limit of `null` is unlimited.
  - Effective entitlements are the plan's values, each replaced by an unexpired override whose value fits its key.
  - `assertWithinLimit` returns `plan_limit_exceeded` with `entitlement` and `limit` in `meta`.
  - The subscription's status does not change them yet (P7).
- Deviation from system architecture §7.3: entitlements are not carried in `StoreContext`. Code reads them at the point of use through `EntitlementsService`, whose cache serves requests and jobs alike. The specification was updated.
- `stores.max` (TEN-003, the follow-up of P1-WP2):
  - The limit of an organization is the highest `stores.max` among its open stores, or the trial plan's when it has none. Product vision §9 records this rule.
  - Store creation checks it under a lock on the organization's row.
  - `staff.max` and the other limits are wired in P7.1.2.
- Flags (system architecture §14):
  - A disabled flag is off for everyone. An enabled flag without rules is on for everyone. Otherwise it is on for its listed stores, a stable share of stores (FNV-1a with a MurmurHash3 finalizer over key and store, 0–9999), or platform staff.
  - Evaluation goes through the OpenFeature server SDK 1.23.0 (`@openfeature/core` 1.12.0) with `DatabaseFlagProvider`, registered under a domain per application because the OpenFeature API is process-wide.
  - Callers use the `FeatureFlags` port; an unknown flag is off.
- `pnpm flags list · set · remove` (new) is how flags change without a release until the platform console (P7). Each change is audited in `platform.audit_logs` with the operator's name.
- Caches (system architecture §9):
  - Entitlements per store, every flag, and whether a user is platform staff: 60 s in each process.
  - A writer publishes an invalidation on the Valkey channel `sb:cache-invalidation` after its commit (`runtime/cache`); every process drops the entry, the publisher first.
  - A process cut off from Valkey empties these caches when it reconnects.
  - An override that expires applies up to 60 s longer.
- `GET /me` gives each store's `entitlements` and `flags`, and the `flags` outside every store. They are read after the transaction, from the caches.

Verify (2026-12-08):

- Limit checks are unit-tested:
  - `store-entitlements.test.ts` covers `has`, `limit` and `assertWithinLimit`: under, at and over a limit, unlimited, overrides, expired and invalid overrides.
  - `entitlements-service.test.ts` covers the cache, invalidation and the organization's store limit.
  - `tenancy.test.ts` covers store creation at the limit.
- A flag changes behavior without a deployment: `src/entitlements-and-flags.int.test.ts` runs `pnpm flags` as a process of its own while the API serves. `GET /me` follows each change without a restart: a listed store, a 100 % share, everyone, off, removal, and a staff-only flag. The same file covers the seeded plans, the 14-day `growth` trial, a 4th store refused with `plan_limit_exceeded` (limit 3), and an override.
- Results:

  | Check | Result |
  | --- | --- |
  | `pnpm test` | Passed; `@sb/api` 475 tests in 65 files |
  | `pnpm coverage:report` | Passed; `@sb/api` 87.35 % lines, 81.35 % functions (floor 80 %) |
  | API integration suite | 176 tests in 12 files passed |
  | `@sb/db` integration suite | 51 tests passed |
  | `pnpm lint`, `pnpm typecheck` | Passed |
  | `pnpm build`, `check:budgets`, `pnpm openapi` | Passed |
  | `pnpm api:diff` | Run in a scratch Git copy, against a base without the new `GET /me` fields: `admin` has no breaking change, `auth` and `system` have no change |
  | `pnpm test:e2e` | Not run; nothing in the front ends changed |

Follow-ups:

- P1-WP8: the admin shows entitlements and flags from `GET /me`; `plan_limit_exceeded` on store creation needs its message.
- P1-WP9: the platform CLI publishes `platform.staff` after it creates or changes staff (`STAFF_TOPIC`); it may take over `pnpm flags`.
- P7: the plan catalog with prices (D5), overrides with their reasons (PLT-004), subscription status in the entitlements, and `subscription.changed` invalidating the cache through `EntitlementsService.invalidate`.

### P1-WP8 — Admin shell and onboarding

**Covers:** I18N-001, TEN-005 · **Depends on:** P1-WP4, P1-WP6 · **Spec:** [UX §3–6][ux]

- [x] P1.8.1 — Authentication screens: sign up, verify email, sign in, forgot and reset password, accept invitation
- [x] P1.8.2 — Create-store wizard
- [x] P1.8.3 — App shell: navigation aware of permissions and entitlements, top bar, store switcher, user menu; responsive
- [x] P1.8.4 — Shared patterns in `packages/ui`: page header, save bar, confirmation dialog, toasts, empty, loading and error states, form fields bound to contract schemas
- [x] P1.8.5 — Settings → General; Settings → Staff & permissions
- [x] P1.8.6 — Session-expiry handling; global API error handling; "no access" and "not found" pages
- [x] P1.8.7 — All strings externalized; right-to-left verified; accessibility check on every screen
- [x] Verify — journeys J1 (to the admin home) and J7 pass end to end on desktop and mobile viewports

Notes (2026-12-08):

- **Verify.** `e2e/tests/journeys.spec.ts` holds J1 and J7, on desktop and mobile, with axe on every screen; all 22 end-to-end tests pass. This machine lacks Chromium's system libraries, and installing them changes its system packages. Instead, the libraries and two fonts were unpacked from their Ubuntu packages into a temporary folder that `LD_LIBRARY_PATH` and `FONTCONFIG_FILE` pointed to; nothing was installed. CI installs them with `playwright install-deps` as before. Later, with approval, the libraries were installed on this machine with `playwright install-deps chromium`, and the 22 tests passed again without the temporary folder.
- **Defects found by the end-to-end run and fixed:**
  - The API's `pnpm dev` compiled once, then started the compiler's watch mode, whose first pass rewrote every file and restarted the API and the worker seconds after the API first answered. A test that started at that moment failed with 502. The script (P0-WP3) now runs the watcher alone and starts the processes after its first pass without errors.
  - Screen readers heard each toast as "Notifications ({hotkey}) …": `ToastProvider` gave the region's name to Radix's per-toast label. The region keeps its name, and each toast is announced as "Notification" (`ui.toast.label`). `ToastProvider` takes a new `toastLabel` property.
  - On a phone, the development-only language switch overflowed the sign-in and sign-up pages by 24 px in `en-XA`. On narrow screens its label is now only read out, and the select is narrower.
  - Home offered an Analyst "Add your business details". Next steps are changes, so that step needs `settings:write`, not `settings:read`.
  - On a phone, a next step's action squeezed its text into a narrow column; the action now wraps below the text.
- **The tests had wrong expectations, now corrected:**
  - `ar-XB` overrides the direction word by word (`@sb/i18n` pseudo.ts), not per sentence.
  - The Analyst preset reads everything (API design §5). It sees Settings → General, read-only, but not Staff & permissions. The admin's `analystMe()` fixture had only `store:read`; it now takes `ROLE_DEFINITIONS.analyst`, and the Home-only cases use a custom role (`homeOnlyMe()`).
  - The role is named "Analyst (read-only)".
  - Toast, invitation and member texts repeat in live regions and in the names of row actions, so the tests match them exactly.
- **The journeys run with three times the default test timeout** (`test.slow()`). Each one crosses many screens, waits for emails from the worker and runs axe on every screen, which takes 17–31 seconds against development servers.
- **Settings → General** needed an API: `GET` and `PATCH /admin/v1/stores/{storeId}/settings/general` (`settings:read`, `settings:write`, audited as `settings.updated`), a versioned resource with `ETag` and `If-Match` (412 with the current state, 428 without the header). It carries the store's name and time zone with the `general` document of `tenant.store_settings`, all changed in one transaction. The store profile's `PATCH` moves the version too. The version is checked before the contents. A weight unit must belong to the unit system (`weight_unit_mismatch`). This is the existing `/settings/{group}` route of API design §10.2, whose text and the data model's `store_settings` row now say this.
- **Shell and navigation** come from `GET /me`. Entries are hidden by permission and by flag, and locked when the plan lacks an entitlement; groups left empty are hidden. A store the user cannot open is not found, like one that does not exist. The last store opened is remembered in the browser.
- **Errors.** Field issues of a 422 or 409 go onto their fields, with catalog messages by field and code (camelCase keys); the API's English message is shown only when the catalog has none. Session expiry: a 401 with a signed-in cache sends the user to sign in with `expired` and `redirect` (paths of the admin only), then empties the cache. Failed changes a screen does not describe become a toast.
- **Shared patterns** in `@sb/ui`: `PageHeader`, `SaveBar`, `ConfirmDialog` (with type-to-confirm), `EmptyState`, `LoadingState`, `Banner`, `Form`, `TextField` and `SelectField` (React Hook Form with `zodResolver`), menus, the drawer and `Badge`.
- **Edits are protected:** pages with unsaved changes ask before leaving. General shows a version conflict with the fields someone else changed, and offers to load their version or save over it.
- **Create-store wizard**, in three steps:
  - Name, then address, then country, currency, time zone and language.
  - The handle is suggested from the name, the currency from the country, and the rest from the browser.
  - Field issues return the user to the step that holds them. `plan_limit_exceeded` names the plan's limit, and a warning shows before trying when the organization is at it.
  - Each submission has a new idempotency key from an injected `IdGenerator` (the router context's `ids`).
  - The admin shows the store's free address with `VITE_STORES_DOMAIN` (default `stores.localhost`).
- **Staff & permissions:**
  - Members, with change of role and removal (confirmed).
  - Open invitations, with resend and revoke (confirmed). Invite with a role; `already_member` and `invitation_open` show on the email field.
  - The Owner role is offered only with `store:transfer`, and dates use the store's time zone.
  - The `staff.max` entitlement shows a warning when the members and open invitations reach it.
- **Defects found by the new tests and fixed:**
  - A successful email verification showed "This link does not work": the call answers 204, and a query's data cannot be `undefined`.
  - The country list named Germany, the United Kingdom and others twice (retired region codes).
  - Leaving the wizard after creating a store asked about unsaved changes.
  - The accessible names of row actions ran words together ("Change roleof …").
- **No bot-challenge widget yet:** after repeated failures, sign-in says to wait or reset the password (`challenge_required`), until the challenge provider of P0-WP8.
- **No storefront link on Home:** the admin does not know the storefront's port and scheme in every environment, so Home shows the store's address as text.
- Results:

  | Check | Result |
  | --- | --- |
  | `pnpm test` | Passed (15 packages); `@sb/admin` 81 tests in 8 files, `@sb/ui` 37, `@sb/i18n` 385 after the Verify fixes; before them `@sb/admin` 80, `@sb/ui` 36, `@sb/contracts` 133, `@sb/i18n` 384, `@sb/api` 490 in 67 files. One earlier full run timed out in `flag-rules.test.ts` (P1-WP7) under load; it passed alone and in the next full run |
  | `pnpm coverage:report` | Passed; `@sb/admin` 92.17 % lines, 72.46 % branches (floor 70 %); `@sb/ui` 100 % lines, 85.13 % branches |
  | `pnpm test:integration` | Passed; API 194 tests in 12 files, `@sb/db` 51, `@sb/testing` 5 |
  | `pnpm lint` (with `KNIP_DISABLE_RAW_TRANSFER=1`), `pnpm typecheck` | Passed |
  | `pnpm build`, `check:budgets`, `pnpm openapi` | Passed; the admin's initial JavaScript is 191.9 kB of 300 kB gzip |
  | `pnpm api:diff` | Run in a scratch Git copy, against a base without the settings routes: `admin` has no breaking change, `auth` and `system` have no change |
  | `pnpm test:e2e` | Passed: 22 tests (11 on desktop, 11 on mobile), with Chromium's libraries unpacked into a temporary folder (see above). J1 took 25–28 s per viewport, J7 17 s. The right-to-left screenshots were reviewed by eye |
  | After the Verify fixes | `pnpm lint` (with `KNIP_DISABLE_RAW_TRANSFER=1`), `pnpm typecheck`, `pnpm test`, `pnpm coverage:report` (`@sb/admin` 92.17 % lines, 72.46 % branches; `@sb/ui` 100 %, 85.13 %), `pnpm build` and `check:budgets` (191.9 kB of 300 kB) passed. `pnpm test:integration` and `api:diff` were not rerun: no API code or contract changed, only the API's development script |
  | `pnpm security:secrets` | Not run; the folder is not a Git repository |

Follow-ups:

- P0-WP8: the bot-challenge widget on sign-in once failures repeat.
- P3: a link from Home to the storefront, once the admin knows its address in each environment.
- P7.1.2: `staff.max` enforced by the API (until then the admin only warns).

### P1-WP9 — Platform operations CLI

**Depends on:** P1-WP5 · **Spec:** [Security §13][sec]

- [x] P1.9.1 — `tools/platform-cli`: find organizations and stores, show a store, change a store's status, create platform staff — through the system data source, every action audited
- [x] P1.9.2 — Seed: a demo organization, two demo stores, and a user for each role
- [x] Verify — the commands are covered by integration tests and described in a runbook

Notes: Completed 2026-12-08 on Linux. `pnpm platform` (runbook: [platform operations CLI](../operations/platform-cli.md)) finds organizations and stores, shows a store, changes its status with a reason, and lists, grants and revokes platform staff. Every command is recorded in `platform.audit_logs`, look-ups included, with actor `system` and the operating-system user as `summary.operator`. `pnpm db:seed` creates Demo Company with Demo Lamps (US, USD) and Demo Tees (DE, EUR), and a user for each of the seven store roles.

- **Placement: `apps/api/scripts/platform.ts`, not `tools/platform-cli`.** The tools may not import the API, so a separate tool would have duplicated the store lifecycle, its event, the audit writer and the cache invalidation. The CLI follows `pnpm flags` instead (root `pnpm platform` → `node scripts/platform.ts`). Its code is system code in `apps/api/src/system/`, the one place in the API that may open the system data source (`db-system-data-source-restricted`).
- **Data sources, least privilege.** Only the staff commands use the system data source (`SYSTEM_DATABASE_URL`, `sb_system`): nothing else may write `platform.platform_staff`. Look-ups and status changes use the runtime role, as the API does, so row-level security still applies to them. In development and test the system URL has its local default, so the CLI's message for a missing one appears only in staging and production (covered by a unit test).
- **A status change is the tenancy module's `ChangeStoreStatus`**, run in a control transaction that the CLI opens and the store adapter joins. The lifecycle's rules, the `store.status_changed` event and the audit entry (from, to, reason, operator) therefore commit together. To make this possible:
  - The use case moved to `tenancy/application/store-status.ts`, unchanged. `stores.ts` imports a value from the billing module's `index.ts`, which loads its NestJS module, and Node.js cannot run its decorators.
  - `ChangeStoreStatus` takes only `store` and `clock`, and `PostgresTenancyStore` only `controlTransaction` of the unit of work.
- **Staff administration** is `StaffAdmin` in the platform module (`domain/staff-roles.ts` holds the four roles, tested equal to the table's). Granting needs an existing account. It creates staff, changes their role (`platform_staff.role_changed`, with the previous role) or restores access. Revoking keeps the row, inactive, so the audit trail keeps pointing at it. After each change the CLI publishes the `platform.staff` invalidation for that user (the P1-WP7 follow-up), and the running API follows at once. `pnpm flags` stays a command of its own.
- **Search** uses `strpos(lower(…))`, not `LIKE`, so the operator's text needs no escaping. It returns at most 20 matches and says when it reached the limit.
- **The CLI has no sign-in.** Its authority is the database credentials it runs with. The runbook states which staff role each task needs; the platform console (P7) enforces the roles. In staging and production it runs under the just-in-time database access of security §13.
- **The seed writes the rows directly** through `sb_system` (`packages/db/src/seed/demo.ts`): `@sb/db` cannot import the API's modules. It writes what the API would write: the organization with its owner and members, the stores with a verified platform domain, a trial on the latest growth plan, settings and counters, and store members with the preset roles. It records no events, since nothing subscribes to them in P1.
  - The password `storebuilder-demo` is stored as a precomputed Argon2id hash with the current parameters. A unit test derives it again; the integration test signs every demo user in.
  - The stores' hostnames use `STORES_DOMAIN`, a new optional setting of the `db:*` commands (default `stores.localhost`).
  - `SEED_STEPS` became `seedSteps(settings)`.
  - The seed's fixed clock (2026-01-01) leaves the demo trials formally ended; trial expiry takes effect in P7.
  - No platform staff are seeded.
- **Integration-only code** (the CLI's database side in `src/system/` and the seed's rows) is excluded from unit coverage, like the other adapters of real connections. The integration tests cover it.
- **Runbooks** have a home now: `docs/operations/`, linked from infrastructure §12 and the documentation map. This one covers "store suspension and reinstatement".
- The test harness exposes `signIn`.
- Results:

  | Check | Result |
  | --- | --- |
  | `pnpm test` | Passed (15 packages); `@sb/api` 511 tests in 70 files, `@sb/db` 65 |
  | `pnpm coverage:report` | Passed; `@sb/api` 87.12 % lines, 81.86 % functions; `@sb/db` 96.27 % lines, 87.95 % functions |
  | `pnpm test:integration` | Passed; API 203 tests in 13 files (`platform-cli.int.test.ts` 9), `@sb/db` 53 (`seed-demo.int.test.ts` 2), `@sb/testing` 5 |
  | `pnpm lint` (with `KNIP_DISABLE_RAW_TRANSFER=1`), `pnpm typecheck` | Passed |
  | Local database | `pnpm db:seed` twice (the second run changed nothing); `pnpm platform stores show demo-lamps` and `stores find` by hostname against it |
  | `pnpm build`, `pnpm test:e2e`, `pnpm api:diff` | Not run: no admin, storefront or API contract changed |

Follow-ups:

- P2–P3: the storefront takes a suspended store offline (security §14), reacting to `store.status_changed`.
- P7 (PLT-001…003): the platform console, with sign-in, single sign-on and the staff roles enforced, replaces the CLI for everyday work.

---

## Phase 2 — Catalog, media and inventory

Goal: merchants build a real catalog and keep stock that is correct under concurrency.

### P2-WP1 — Media service

**Covers:** MED-001, MED-002, MED-003 · **Depends on:** P1 · **Spec:** [Architecture §12][arch] · [Security §6.4][sec]

- [x] P2.1.1 — Schema `media`; `ObjectStorage` port with an S3 adapter
- [x] P2.1.2 — Upload flow: request a slot (declared type and size validated) → direct upload → complete (type sniffed, dimensions read, SVG sanitized)
- [x] P2.1.3 — `ImageTransformer` port with an imgproxy adapter: signed URLs for resize, format and focal-point crop
- [x] P2.1.4 — Media API: list, search, update alt text and focal point, delete with a usage check
- [x] P2.1.5 — Cleanup job for abandoned uploads and deleted media; storage-usage counter per store
- [x] P2.1.6 — Upload security corpus in tests
- [x] Verify — valid images upload and render in several sizes; a scripted SVG and a type-spoofed file are rejected or sanitized

Notes:

- **Completion is asynchronous.** `POST /media/{id}/complete` answers `202` with the media `processing`; the worker's `media.inspect` job reads and judges the file, so no transaction stays open while object storage is read or written (the rule of CLAUDE.md). The status `processing` and the column `failure_reason` are new in the data model; the client polls `GET /media/{id}` until the media is `ready` or `failed`.
- **Stepped tenant jobs.** `SteppedTenantJobProcessor` (`runtime/queue/tenant-job.ts`) runs each step of a job in its own unit of work under the job's store, and nothing between the steps. Inspection and cleanup use it.
- **Cleanup fans out per store.** The nightly `scheduled.media_cleanup` (04:20 UTC) lists stores through the tenancy module's new `StoreDirectory` (exported by `TenancyWorkerModule`) and queues one `media.cleanup` per store, one per store and day, so every query keeps row-level security. Deleted media is purged at the next run; abandoned and failed uploads after a day; inspections waiting an hour are asked for again.
- **WebP only.** imgproxy's open-source image cannot write AVIF (tech stack §3.14): delivery asks for WebP. AVIF uploads are accepted.
- **Limits.** 20 MiB a file (SVG 2 MiB), 50 megapixels, 16,384 pixels a side, checked from the header without decoding. `media_storage_usage` counts the bytes and files of ready media; the plan limit `storage.max_bytes` is not enforced until billing (P7).
- **Usage check.** `MediaReferences` always answers 0 until products can show media (P2-WP2), which supplies the real count; the `409` with `confirm=true` is in place and tested with a fake.
- **SVG** is checked to be an SVG document without a document type before DOMPurify sanitizes it (security §6.4); the clean file replaces the upload.
- **Test services.** `@sb/testing` starts RustFS and imgproxy on a Docker network of their own when asked (`createTestServicesSetup(prepare, { media: true })`); the API's integration run does, and the harness configures the API for them. The isolation fixture provides a `mediaId`; the role matrix, the isolation suite and the audit suite cover the six media routes.
- **New settings** of the API: `STORAGE_ENDPOINT`, `STORAGE_PUBLIC_ENDPOINT`, `STORAGE_REGION`, `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY_ID`, `STORAGE_SECRET_ACCESS_KEY`, `STORAGE_FORCE_PATH_STYLE`, `IMGPROXY_URL`, `IMGPROXY_KEY`, `IMGPROXY_SALT`, defaulting locally to the services of `pnpm infra:up` (`apps/api/.env.example`); the container smoke test sets them.
- **Integration-only code** (`postgres-media-repository.ts`, `s3-object-storage.ts`, and `@sb/testing`'s `media.ts`) is excluded from unit coverage, like the other adapters of real connections.
- Results:

  | Check | Result |
  | --- | --- |
  | `pnpm test` | Passed (15 packages); `@sb/api` 583 tests in 73 files, 71 of them in the media module |
  | `pnpm coverage:report` | Passed; `@sb/api` 87.64 % lines, 81.93 % functions; `@sb/testing` 100 % |
  | `pnpm test:integration` | Passed; API 264 tests in 14 files (`media.int.test.ts` 9), `@sb/db` 53, `@sb/testing` 5 |
  | Verify | `media.int.test.ts`: a PNG uploads with the pre-signed URL and renders through imgproxy at 320 and 640 pixels and as a 320-pixel thumbnail; a scripted SVG is sanitized and rendered; an HTML page declared as PNG and a decompression-bomb header fail and their files are removed; a different type or size is refused by storage (403); originals and tampered URLs are refused (403) |
  | `pnpm lint` (with `KNIP_DISABLE_RAW_TRANSFER=1`), `pnpm typecheck`, `pnpm db:check` | Passed |
  | `pnpm security:code`, `security:secrets`, `security:licenses`, `security:audit` | Passed; the audit reports moderate advisories of `glob` 10 and `minimatch` 9, which come through testcontainers and were there before |
  | `pnpm api:diff` | No breaking change (the Admin API gains the media routes) |
  | `pnpm build`, `pnpm test:e2e` | Not run: no admin or storefront change |

Follow-ups:

- ~~P2-WP2: products count their media in `MediaReferences`, so deleting media in use asks for confirmation.~~ Done in P2-WP2.
- P2 admin screens: the media library and picker upload with the slot, then poll until the media settles.
- P7: enforce `storage.max_bytes` against `media_storage_usage` when a slot is requested.

### P2-WP2 — Product core

**Covers:** CAT-001, CAT-002, CAT-003, CAT-009 · **Depends on:** P2-WP1 · **Spec:** [Data model §4][data] · [API design §10.2][api]

- [x] P2.2.1 — Schema: `products`, `product_options`, `product_variants`, `product_media`
- [x] P2.2.2 — Contracts and validation: handle rules, at most three options, variant limit, option and variant consistency, non-negative prices
- [x] P2.2.3 — Use cases: create, update with optimistic concurrency, change status, duplicate, soft-delete; default variant for products without options
- [x] P2.2.4 — Variant matrix generation from options, preserving existing variants when options change
- [x] P2.2.5 — Rich-text sanitization on write; cross-site-scripting corpus in tests
- [x] P2.2.6 — Admin API with list filters, search, sorting and cursor pagination; indexes checked against the large seeded store
- [x] P2.2.7 — Events `product.created`, `product.updated`, `product.deleted`
- [x] Verify — contract, isolation and property tests (matrix generation) pass; list queries meet NFR-PERF-04 on 10,000 products

Notes:

- **Variant limit** is the API setting `CATALOG_VARIANTS_MAX` (default 100, at most 1,000), not a plan entitlement: a new entitlement would need a plan data migration. Contracts accept up to `PRODUCT_VARIANTS_CEILING` (1,000) variants in a request; the use case answers `422 too_big` at `variants` (listed) or `options` (generated) beyond the setting.
- **One versioned resource.** Status changes are a `PATCH` of `status`, with no route of their own. `options` without `variants` regenerate the matrix (`followOptions`): each existing variant is kept where its values continue. Values and option names compare case aside; a renamed one follows by position; a new option gives existing variants its first value; colliding variants keep the first. New variants take the first variant's selling terms. Listed `variants` replace the set; those left out are soft-deleted. `published_at` is set the first time the product becomes `active` and kept.
- **Handles** are Unicode lowercase letters and digits of any script in hyphenated words (`HANDLE_PATTERN`). One generated from the title takes `-2`, `-3`… when taken. A taken handle the merchant gives answers `409` (`issues[0].path = handle`). A race for one answers `409` too: the insert uses `on conflict do nothing`, the update a savepoint.
- **Media references** (the P2-WP1 follow-up). The media module exports `MediaAccess` (ready images locked `FOR SHARE` while a product starts to show them; views for responses) and `MediaReferenceRegistry`, where the catalog registers its products. The media module imports no other module. `DeleteMedia` locks the media row (`FOR UPDATE`) before counting uses. After `confirm=true` it always releases: product and variant references go, deleted products included, so the cleanup can remove the row. Each live product changed records `product.updated`.
- **Rich text** is sanitized by a runtime adapter shared by modules (`runtime/security/rich-text.ts`; allow-list in security §6.1). The jsdom declaration moved next to it. The cross-site-scripting corpus is `runtime/security/xss-corpus.ts` (45 payloads).
- **No GIN or trigram indexes** (deviation from data model §4, which named a GIN index on `tags` and a trigram index on `title`). Under forced row-level security `ILIKE` and `@>` are not leakproof, so PostgreSQL never uses them as index conditions. Checked with `EXPLAIN` as `sb_runtime`: even with sequential scans off, the trigram index was read only for `store_id`. Search (titles and SKUs), tag, vendor and type filters therefore read the store's rows through the `(store_id, <sort>, id)` index. Data model §1.5 now states the rule. Migration 0008 was changed before it left this branch.
- **Large store.** `pnpm db:seed` gains the `demo-large` store and the `large-catalog` step: 10,000 products and 22,500 variants, generated in SQL with UUIDv8 identifiers derived from the store and the number. Plain `md5()::uuid` identifiers failed the cursor's UUID check.
- **Gates.** The isolation fixture provides a `productId` (a product per call), the role matrix covers `{productId}`, and the audit suite has scenarios for the four audited product routes (`product.created`, `product.updated`, `product.deleted`, `product.duplicated`).
- **Not in this package:** video by URL (CAT-003, with the media module's video support), `template_suffix` (P3) and `publish_at` (P6), collection and stock filters of the list (P2-WP4, P2-WP3), `POST /products/bulk` (P2-WP7). The product repository is excluded from unit coverage like the other adapters of real connections.
- Results:

  | Check | Result |
  | --- | --- |
  | `pnpm test` | Passed (15 packages). `@sb/api` has 683 tests in 78 files, 9 of them the catalog's (domain with fast-check properties of the variant matrix, use cases, controller, adapters) and `rich-text.test.ts` with the XSS corpus. `@sb/contracts` has 141 tests, `@sb/db` 67. `flag-rules.test.ts` (platform) once timed out at 5 s under the load of the full parallel run, then passed alone and in every later run |
  | `pnpm coverage:report` | Passed; `@sb/api` 88.69 % lines, 83.88 % branches, 84.12 % functions; `@sb/db` 81.44 % functions |
  | `pnpm test:integration` | Passed; API 337 tests in 16 files (`catalog.int.test.ts` 9, `catalog-performance.int.test.ts` 12), `@sb/db` 53 (the seed makes 10,000 products and 22,500 variants, nothing new on a second run), `@sb/testing` 5 |
  | Verify | Contract tests (`catalog.test.ts`), the isolation suite with `productId`, and the matrix property tests pass. On 10,000 products through the API, p95 of 30 calls each: newest first 52.6 ms, by title 49.0, second page 101.1, title search 97.6, SKU search 90.4, tag 51.2, status and vendor 76.7, type 63.7, with variants and media 55.8, search with no match 100.6; budget 300 ms. Plans as `sb_runtime`: the sorts use `products_store_id_updated_at_id_idx` and `products_store_id_title_id_idx`. On the local seeded `demo-large`, `EXPLAIN ANALYZE`: a sorted page 0.3–0.6 ms, search 33 ms, tag and vendor 6 ms |
  | `pnpm lint` (with `KNIP_DISABLE_RAW_TRANSFER=1`), `pnpm typecheck`, `pnpm db:check` | Passed |
  | `pnpm security:code`, `security:secrets`, `security:licenses`, `security:audit` | `security:licenses` and `security:audit` passed (the audit's moderate `glob` and `minimatch` advisories were there before); `security:code` and `security:secrets` after the commit: passed (Semgrep 0 findings, the new catalog, media and rich-text sources among the files scanned; gitleaks no leaks in 37 commits) |
  | `pnpm api:diff` | No breaking change (the Admin API gains the product routes) |
  | `pnpm build`, `pnpm test:e2e` | Not run: no admin or storefront change |

Follow-ups:

- P2 admin screens: the product editor and list on these routes (P2-WP6).
- Search at the plan limits above 10,000 products: a store-bounded scan grows with the store; NFR-PERF-04 is measured at 10,000. Revisit (a search engine query for admin lists, or normalized leakproof columns) if larger stores near the budget.
- P3: the storefront renders `description_html` through the one audited component.

### P2-WP3 — Inventory

**Covers:** INV-001, INV-002, INV-003 · **Depends on:** P2-WP2 · **Spec:** [Commerce flows §6][flows] · [Testing §5.3][test]

- [x] P2.3.1 — Schema: `locations` (a default created at provisioning), `inventory_levels`, `inventory_movements`, `inventory_reservations`
- [x] P2.3.2 — Atomic operations `adjust` and `set`, each writing its ledger row in the same transaction
- [x] P2.3.3 — Tracking flag and out-of-stock policy per variant; computed availability
- [x] P2.3.4 — Admin API: levels, single and bulk adjustments, movement history
- [x] P2.3.5 — Event `inventory.level_changed`
- [x] P2.3.6 — Concurrency and property tests for the invariants
- [x] Verify — of 100 concurrent decrements against 10 units of a "stop selling" variant, exactly 10 succeed; the ledger sums to the level

Notes:

- **Hooks between modules are synchronous registries, not event subscribers.** Inventory registers a provisioning step (`default-location`) with tenancy's new `ProvisioningSteps`, and a `VariantListener` with the catalog's new `VariantListenerRegistry`. Both run in the transaction of the change: a store is never provisioned without its default location, and a variant never exists without its level. Registries follow the pattern of the media module's `MediaReferenceRegistry` (P2-WP2). The worker's provisioning steps stay tenancy's own, since the worker creates no stores.
- **Levels exist for every live variant at the default location.** They come from the migration's backfill for existing stores (`0009_inventory.sql`: one default location per store and a zero level per live variant, set per store because the migrator is subject to row-level security), the catalog listener for new variants, and an upsert on adjustment. The demo seed writes the default locations, and `largeCatalogLevelsStatement` the large store's 22,500 zero levels; zero keeps the empty ledger summing to them.
- **Adjustments lock rather than use one conditional `UPDATE`.** Commerce flows §6.3 specifies a single statement for reservations (P4). A staff adjustment carries up to 100 changes that must apply all or none, so it locks the variants' settings (`FOR SHARE`) and then their levels (`FOR UPDATE`, in variant order, which prevents deadlocks), decides every change, and only then writes. Commerce flows §6.2 now describes this.
- **The reason is an enum.** `correction`, `received`, `returned`, `damaged`, `theft_or_loss`, `promotion`, `other`; the table requires it exactly for `adjustment` movements. The data model had left reasons open.
- **Reservation index** is the partial `(store_id, expires_at) WHERE status = 'active'` instead of the data model's `(status, expires_at)`, because every tenant index starts with `store_id` (the migration lint). Data model §4 is updated.
- **Actors.** Movements accept `staff`, which nothing writes before platform staff act in stores (P7); the module's actor type and the outbox use `user`, `shopper`, `app` and `system`. Movement identifiers are not exposed, so there is no TypeID prefix for them.
- **The default location is named `Default location`** in English, as the store's data rather than interface text; renaming it comes with locations management (P9).
- **The verify step runs through the use cases, not HTTP.** The Admin API allows 20 requests a second per session (burst 40), so 100 concurrent HTTP calls would mostly answer `429`. The test runs 100 adjustments concurrently, each in its own unit of work of the API's `UnitOfWork`, as a request does. A 12-request HTTP burst separately proves the `409` path.
- **Progress table:** the total read 16 after P2-WP2 though the phases' rows summed to 18; it now reads 19.
- Results:

  | Check | Result |
  | --- | --- |
  | `pnpm test` | Passed (15 packages) on the second run. `@sb/api` has 713 tests in 81 files: inventory's `domain/stock.test.ts` (13, with fast-check properties) and `application/inventory.test.ts`, the catalog's listener tests and tenancy's `provisioning-steps.test.ts`. `@sb/db` has 74 tests, the inventory schema's rules among them. In the first full run `flag-rules.test.ts` (platform) timed out at 5 s under load again, as noted for P2-WP2; it passed alone three times and in the rerun |
  | `pnpm coverage:report` | Passed; `@sb/api` 87.71 % lines, 82.01 % branches, 82.31 % functions; `@sb/db` 82.35 % functions |
  | `pnpm test:integration` | Passed; API 380 tests in 17 files (`inventory.int.test.ts` 10; the isolation suite and the role × endpoint matrix cover the four new routes; the audit suite has an `adjustInventory` scenario), `@sb/db` 53 (the seed writes 3 default locations and 22,500 levels, nothing new on a second run), `@sb/testing` 5 |
  | Verify | Of 100 concurrent decrements of 1 against 10 units of a "stop selling" variant, exactly 10 succeed and 90 answer `insufficient_stock`. On hand ends at 0, the ledger sums to 0, and there are 11 movements (737 ms). A property test of 15 runs of up to 30 random concurrent changes over three variants keeps every level equal to its ledger and never below zero. 20 adjustments of two variants in opposite orders do not deadlock. A 12-request HTTP burst against 5 units answers 5 × `200` and 7 × `409` |
  | `pnpm lint` (with `KNIP_DISABLE_RAW_TRANSFER=1`), `pnpm typecheck`, `pnpm db:check` | Passed. `0009_inventory.sql` is applied locally: 24 stores got default locations, and 22,500 live variants got levels |
  | `pnpm security:licenses`, `security:audit` | Passed (no dependency changed; the moderate `glob` and `minimatch` advisories were there before) |
  | `pnpm security:code`, `security:secrets` | After the commit: passed (Semgrep 0 findings in 466 files, the inventory module's among them; gitleaks no leaks in 38 commits) |
  | `pnpm api:diff` | No breaking change (the Admin API gains the inventory routes) |
  | `pnpm build`, `pnpm test:e2e` | Not run: no admin or storefront change |

Follow-ups:

- P2-WP6: the editor's inventory section and the adjustment dialog on these routes.
- P4: reservations, sales, fulfillments, cancellations and restocks write their movements through this module, the reservation as the single conditional statement of commerce flows §6.3.
- P2-WP4 and P2-WP5: automated collections and the search indexer subscribe to `inventory.level_changed`.

### P2-WP4 — Collections

**Covers:** CAT-004, CAT-005 · **Depends on:** P2-WP2 · **Spec:** [Data model §4][data]

- [x] P2.4.1 — Schema: `collections`, `collection_products`
- [x] P2.4.2 — Manual collections: add, remove, reorder; sort orders
- [x] P2.4.3 — Automated collections: rule schema, evaluator, membership job triggered by product and inventory events, full-rebuild command
- [x] P2.4.4 — Admin API; events `collection.created`, `collection.updated`, `collection.deleted`
- [x] Verify — rule-evaluator unit tests pass; membership reflects a product change within five seconds

Notes:

- **Membership is an event subscriber, not a separate job queue.** `catalog.collection_membership` is the platform's first subscriber (system architecture §10.1). It handles `product.created`, `product.updated`, `product.deleted`, `inventory.level_changed`, `collection.created` and `collection.updated`. The outbox already delivers once per subscriber, in order per aggregate, with retries and dead letters; a queue of its own would repeat that. The worker's `EVENT_SUBSCRIBERS` now come from the modules' worker modules.
- **Revisions instead of a rebuild flag.** `collections.rules_revision` moves when the rules or `rules_match` change, and `membership_revision` records the revision last matched. A `collection.*` event rebuilds a collection only while they differ, so the rebuild's own `collection.updated` ends the chain. The Admin API shows `membershipPending`. The full-rebuild command marks every automated collection stale and announces it: `pnpm platform collections rebuild <store>`, audited as `collections.rebuild_requested`.
- **Locks.** Matching one product locks the store's automated collections `FOR SHARE`, then the product `FOR UPDATE`; a rebuild locks its collection `FOR UPDATE`. A product's matching and a rebuild of the same collection therefore never interleave, and a product change waits for neither.
- **Stock through a registry.** The catalog cannot import inventory (inventory depends on it), so inventory's `InventoryWorkerModule` provides `CollectionStockRegistry` with available stock summed over locations, the pattern of `VariantListenerRegistry` (P2-WP3). A `stock` rule counts tracked variants only.
- **Rules.** `tag` (`equals`, `not_equals`), `title`, `vendor` and `productType` (`equals`, `not_equals`, `contains`, `not_contains`, `starts_with`, `ends_with`, case ignored), `price` and `stock` (`greater_than`, `less_than`, met by some variant); 1 to 60 per automated collection, `all` or `any`. The data model had left the rule schema open; data model §4 and API design §10.2 now describe it.
- **Sort orders:** `manual` (manual collections only), `title_asc`, `title_desc`, `price_asc`, `price_desc` (the lowest live variant price), `created_desc` (the default of an automated collection), `created_asc`.
- **Manual products are replaced as a whole.** `PUT …/products` takes the ordered list, at most 5,000, at the collection's version (`If-Match`): add, remove and reorder are one request, as the editor's drag and drop sends them. Positions start at 1 and exist exactly for manual rows.
- **Deleted products.** Reads leave deleted products out at once, and `product.deleted` removes their rows in every collection with a `collection.updated` each. A manual collection's version does not move then.
- **Collections are deleted outright** (their rows cascade); nothing refers to a collection yet. Discounts (P5) and menus (P3) will need to handle deletion when they refer to collections.
- **The image is a media reference** (MED-003): the catalog registers `CollectionMediaReferences`, so deleting an image a collection shows asks for confirmation and then clears it (`collection.updated`).
- **Defaults:** a new collection is unpublished unless `published` is given. `template_suffix` comes with themes (P3).
- **The product list filters by `collectionId`** (deferred from P2-WP2). Its stock filter, deferred to P2-WP3, was not built there: it needs inventory's levels in the catalog's query, and is a follow-up below.
- **Shared SQL helpers.** `violates` and `containing` moved from the product repository to `infrastructure/sql-helpers.ts` for both repositories.
- **The rebuild command opens its own store transaction** (`system/collection-rebuild.ts`, with `withStore` and a tenant scope), as `store-status.ts` does: `pnpm platform` runs under Node's type stripping, which cannot load the decorated `UnitOfWork`. The first full integration run caught this: every `platform-cli.int.test.ts` test failed because the script could not start. `platform-cli.int.test.ts` now also runs `collections rebuild` through the script.
- Results:

  | Check | Result |
  | --- | --- |
  | `pnpm test` | Passed (15 packages). `@sb/api` has 762 tests in 86 files: the rule evaluator (`domain/collection-rules.test.ts`, with fast-check properties: `all` and `any`, negation, case and order independence), the collection use cases and matching on the in-memory test bed, the collections controller, the subscriber, the stock registry, the outbox adapter and the CLI command. `@sb/contracts` has 148 (`collections.test.ts`), `@sb/db` 74 |
  | `pnpm coverage:report` | Passed; `@sb/api` 88.14 % lines, 81.97 % branches, 83.1 % functions; `@sb/db` 80.76 % functions. The collection repository and the CLI's rebuild join the database adapters excluded from unit coverage, and are covered by the integration tests |
  | `pnpm test:integration` | Passed on the second run; API 450 tests in 18 files (`collections.int.test.ts` 9; the isolation suite and the role × endpoint matrix with a `collectionId`; four audit scenarios; `platform-cli.int.test.ts` with `collections rebuild`), `@sb/db` 53, `@sb/testing` 5. The first run failed in `platform-cli.int.test.ts` (8 tests): the script could not load the decorated `UnitOfWork` (see the notes) |
  | Verify | The rule-evaluator unit tests pass. Through the API with the worker running, an automated collection gained a product within 429–685 ms of its creation, and lost it within 405–546 ms of a change of its tags, over six runs (bound 5 s). Stock rules follow an inventory adjustment, a change of rules rebuilds the collection, and the operator's rebuild restores memberships deleted behind the platform's back |
  | `pnpm lint` (with `KNIP_DISABLE_RAW_TRANSFER=1`), `pnpm typecheck`, `pnpm db:check` | Passed. `0010_collections.sql` is applied locally |
  | `pnpm security:licenses`, `security:audit` | Passed (no dependency changed; the moderate `glob` and `minimatch` advisories were there before) |
  | `pnpm security:code`, `security:secrets` | After the commit: passed (Semgrep 0 findings in 478 files, the collection sources among them; gitleaks no leaks in 41 commits) |
  | `pnpm api:diff` | No breaking change (the Admin API gains the collection routes and the product list's `collectionId`) |
  | `pnpm build`, `pnpm test:e2e` | Not run: no admin or storefront change |

Follow-ups:

- P2-WP6: the collection screens (list, editor with the rule builder, the product picker with drag and drop) on these routes; the product list's stock filter, which needs inventory's levels.
- P2-WP5: the search indexer subscribes to `collection.*` and reads memberships for the product documents.
- P3: storefront collection pages and `template_suffix`; P3 menus and P5 discounts must handle a deleted collection.

### P2-WP5 — Search indexing

**Depends on:** P2-WP3, P2-WP4 · **Spec:** [Architecture §11][arch]

- [x] P2.5.1 — `SearchEngine` port and Meilisearch adapter; index settings as code
- [x] P2.5.2 — Product search document and builder: titles, options, prices, availability, collections, image
- [x] P2.5.3 — Indexer subscribed to product, inventory and collection events, with batching and retry; store filter injected into every query
- [x] P2.5.4 — Reindex command for one store and for all, with a zero-downtime swap
- [x] P2.5.5 — Consistency job comparing database and index counts, with a metric
- [x] Verify — changes appear in the index within five seconds; a cross-store search returns nothing

Notes:

- **A durable queue table between the events and the engine.** The subscriber `search.index_products` (product, `inventory.level_changed` and `collection.*` events) records the changed product or collection in `tenant.search_index_queue` in the event's transaction: no network call in it (engineering standards §4.2). After commit it asks for a sync of the store, deduplicated by BullMQ (`keepLastIfActive`), a moment later; the batching is the queue's. A sync writes, waits until Meilisearch has applied the task, and only then deletes the rows at the revision it read, so a change made meanwhile stays queued. Retries are BullMQ's (5 attempts); the rows survive them. Data model §4 has the table.
- **One `search-index` job at a time across every worker.** A sync that read older data must not overwrite a newer write. The worker host sets BullMQ's global concurrency of the queue to 1 (`QUEUE_GLOBAL_CONCURRENCY`) and caps its own there too; long work is a chain of short jobs, so syncs run between the links. The throughput limit this sets is a follow-up below.
- **Collections.** A changed or deleted collection rewrites only the products whose membership the index has wrong (held by the collection but not named by their documents, or the reverse); members that changed otherwise come with their own events. The catalog's subscriber announces each change of an automated collection's members with `collection.updated` (P2-WP4), so automated memberships reach the index too.
- **Two kinds of reindex.** "A zero-downtime swap" is the reindex of every store: a new index `<index>_<run>`, written by its job chain and by every sync while a Valkey flag names it, swapped in atomically (`swapIndexes`), then dropped. The flag is also the lock (a second reindex is refused while one runs, and a run whose flag expired or was replaced stops without swapping); it expires an hour after the last page. A store's reindex rewrites its documents in place and then prunes those whose products are gone: no swap, and no moment without results either, since a shared index cannot be swapped per store.
- **`pnpm platform search reindex <store> | --all`** records `search.reindex_requested` and queues the first job; the worker does the rest. The CLI cannot load decorated classes, so the job definitions are plain (`infrastructure/search-jobs.ts`).
- **Consistency.** `scheduled.search_consistency` (hourly at :35) queues `search-index.check` per store. Queued changes: the sync is asked for again, which also recovers a lost request. Counts differ with nothing queued: the store is reindexed. Metrics `sb.search.consistency.checks` (`outcome`) and `sb.search.consistency.drifted_documents` (infrastructure §8).
- **Exports for other modules.** The catalog's `CatalogProducts` (snapshots of live products), inventory's `InventoryAvailability` (the sale rule, factored as `sellable` in `domain/stock.ts` so that per-location and summed checks share it), and `MediaAccess` in the worker. The worker now imports `ValkeyModule` for the flag.
- **No search HTTP endpoint yet.** The engine port's `search` (store filter first, values escaped) is what storefront search will call in P3; the integration test exercises it, including a value that tries to close its quotes.
- **Settings.** `MEILISEARCH_URL`, `MEILISEARCH_API_KEY` (the application key from the bootstrap; locally its derived value is a default) and `SEARCH_INDEX_PREFIX` (default `sb`) in `apps/api/env.ts`; staging and production must set the first two. `@sb/testing` starts Meilisearch for the API's integration tests.
- **Found while testing.** Two overlapping reindexes of every store would have swapped an incomplete index in: the second's start dropped the first's index as left behind, Meilisearch created it again on the first's next write, and the first then swapped it. The flag became the lock described above, with unit tests. `platform-cli.int.test.ts` waits for the reindex it queues to finish, so that later files never find one running.
- Results:

  | Check | Result |
  | --- | --- |
  | `pnpm test` | Passed (15 packages). `@sb/api` has 793 tests in 92 files: the document, the filter's escaping (a fast-check property) and the settings; syncs, collections, both reindexes, the lock and the check on the in-memory test bed; the subscriber, the job chains and producers; inventory's availability; the CLI command. `@sb/db` 75 (the queue table's schema) |
  | `pnpm coverage:report` | Passed; `@sb/api` 88.76 % lines, 82.52 % branches, 83.65 % functions. The Meilisearch adapter, the queue repository, `CatalogProducts` and the CLI's reindex join the adapters excluded from unit coverage, and are covered by the integration tests; `@sb/testing` excludes its Meilisearch starter like its media one |
  | `pnpm test:integration` | Passed on the first run; API 457 tests in 19 files (`search.int.test.ts` 6; `platform-cli.int.test.ts` with `search reindex`), `@sb/db` 53, `@sb/testing` 5 |
  | Verify | Through the API with the worker running, against Meilisearch 1.56.2: a product was in the index within 357–894 ms of each change (created, renamed, stocked, added to a collection, its collection deleted, deleted) over three runs (bound 5 s). Another store's search, document count and identifiers return nothing, also for a filter value that tries to close its quotes. A store's reindex and the hourly check restore a damaged store; a reindex of every store keeps the product searchable throughout and swaps its index in |
  | `pnpm lint` (with `KNIP_DISABLE_RAW_TRANSFER=1`), `pnpm typecheck`, `pnpm db:check` | Passed. `0011_search_index_queue.sql` is applied locally |
  | `pnpm security:licenses`, `security:audit` | Passed; `meilisearch` 0.63.0 is MIT with no dependencies. The audit lists the moderate `glob` and `minimatch` advisories seen before and a low, development-only `minimatch` 11.0.8 advisory, none from this change |
  | `pnpm security:code`, `security:secrets` | After the commit: passed (Semgrep 0 findings in 497 files, the search sources among them; gitleaks no leaks in 42 commits) |
  | `pnpm api:diff` | No change (no route was added) |
  | `pnpm build`, `pnpm test:e2e` | Not run: no admin or storefront change |

Follow-ups:

- P3: storefront search and filtered collection pages through `SearchEngine.search`, with the database fallback when the engine is down (system architecture §11).
- Throughput: one `search-index` job at a time across the platform keeps writes in order but bounds indexing for all stores together; measure under the M1 load profile, and order per store instead (for example BullMQ groups) if it falls behind.
- ~~P2-WP7: imports change many products at once; check that their events batch into few syncs.~~ Checked in P2-WP7 by reading the code, not measured: see its notes.
- P0-WP8: staging needs `MEILISEARCH_URL` and `MEILISEARCH_API_KEY`, and an alert on `sb.search.consistency.checks` with `outcome=drift`.

### P2-WP6 — Admin catalog screens

**Covers:** CAT-006, CAT-007, MED-003 · **Depends on:** P2-WP2, P2-WP3, P2-WP4 · **Spec:** [UX §4–5][ux]

- [x] P2.6.1 — Product list: search, filters, sort, pagination, bulk actions, state in the URL
- [x] P2.6.2 — Product editor: details, rich text, media manager, pricing, inventory, shipping, options and variants, SEO preview, status, conflict handling
- [x] P2.6.3 — Collections: list; editor with product picker and ordering, or rule builder with a live match count
- [x] P2.6.4 — Inventory table with inline editing, adjustment reasons and history
- [x] P2.6.5 — Media library and reusable media picker; Settings → Locations
- [x] P2.6.6 — Accessibility and right-to-left checks on every screen
- [ ] Verify — journey J2 passes end to end; in a walkthrough, a 3 × 4 variant product with five images is created in under five minutes

Notes:

- **Not finished: the walkthrough of Verify.** Journey J2 passes end to end, but a person still has to create a 3 × 4 variant product with five images and time it (budget five minutes). The automated J2 is not that measure. Verify stays unticked until then, and the progress table counts P2-WP6 as open.
- **Screens.** Products: list and editor (new, edit, duplicate, delete). Collections: list and editor, manual or automated. Inventory. Content → Media library. Settings → Locations. The navigation shows each by permission. List filters, sort and cursor live in the URL (`lists/pages.ts`).
- **API additions** (backward compatible; API design §10.2):
  - the product list's `stock` filter, a subquery the inventory module provides through the catalog's `StockedVariantsRegistry`;
  - `GET /collections/rule-matches`, the rule builder's live count. It is a GET because a non-GET admin route must declare an audit action; the rules travel as JSON in the query, at most 8,192 characters;
  - names of the product and variant on each inventory level, read through `CatalogVariants.labels`.
  - The contract checker of the tests now prefers a route's static segments, so `/collections/rule-matches` is not read as `/collections/{id}`.
- **Bulk actions** (status, delete) run as one request per product, four at a time (`runBulk`), until bulk jobs (P2-WP7). Products that fail stay selected with the reason.
- **Reordering** of images and of a manual collection's products uses move up and down buttons, which work with a keyboard and a screen reader; drag and drop is not built.
- **Settings → Locations is read-only**: the API has no route to create or change a location yet. Stock is adjusted on the inventory screen with a reason, and the editor saves counted quantities after the product (`received` for a new product, `correction` otherwise).
- **Uploads** go from the browser straight to the pre-signed storage URL (`media/upload.ts`); this is the admin's one `fetch` outside the typed client (admin README).
- **Amounts** are typed in the store's locale and read digit by digit into minor units (`@sb/i18n` `parseAmountInput`), with no floating-point arithmetic.
- **Fixed while finishing.** Message keys made from API values (`in_stock`, `-updatedAt`, `theft_or_loss`, 28 in all) broke the catalog's camelCase rule. They are now converted by typed helpers (`messageKeyOf`, `sortKeyOf`), so the compiler still checks each key. J2 now saves the product as active, as UX §7 has it, and checks the list shows it so.
- **Data table column visibility** (UX §9 composites) is not built; the lists show fixed columns.
- Results:

  | Check | Result |
  | --- | --- |
  | `pnpm test` | Passed in every package; in the full parallel run one API test (`http-app.test.ts`, liveness) timed out at 7 s under load, and the API passed alone (797 tests in 93 files). `@sb/admin` 128 tests in 14 files, `@sb/ui` 52, `@sb/i18n` 854, `@sb/contracts` 151 |
  | `pnpm coverage:report` | Passed; `@sb/admin` 87.39 % statements, 71.93 % branches (floor 70 %); `@sb/ui` 84.21 % branches; `@sb/i18n` 98.78 % branches (the unreachable limit check in `parseAmountInput` was removed, and the ASCII-digit and fallback paths tested); `@sb/api` 88.74 % statements |
  | `pnpm test:integration` | Passed; API 467 tests in 19 files (the stock filter, the live rule count and the role × endpoint matrix with the new route among them), `@sb/db` 53, `@sb/testing` 5 |
  | `pnpm test:e2e` | Passed; 26 tests on desktop and mobile, including J2 and a pass over every catalog screen with axe, left to right and right to left |
  | Verify | J2 passed end to end on desktop (19.7 s) and mobile (23.1 s): a product with 3 sizes × 4 colors, a price and quantity for all twelve variants, five images uploaded and inspected by the worker, saved as active, then shown in the list with its twelve variants, price and status. **The walkthrough was not run**: it needs a person |
  | `pnpm lint` (with `KNIP_DISABLE_RAW_TRANSFER=1`), `pnpm typecheck`, `pnpm db:check` | Passed |
  | `pnpm build`, `pnpm check:budgets` | Passed; the admin's initial JavaScript is 203.1 kB of 300 kB gzip. Tiptap is in a chunk of its own (129.8 kB gzip) that only the editors load |
  | `pnpm security:licenses`, `security:audit` | Passed; 816 packages, every license permitted. The audit lists only moderate and low advisories (`glob`, `minimatch`, and `esbuild` in development) |
  | `pnpm security:code`, `security:secrets` | After the commit: passed. Semgrep first flagged the stock and quantity patterns of the catalog forms (regular-expression denial of service); both are anchored, without nested repetition and at most 11 characters, so they carry a reviewed `nosemgrep`. Then 0 findings in 529 files; gitleaks no leaks in 48 commits |
  | `pnpm api:diff` | No breaking change; the admin surface gains `previewCollectionRules`, the `stock` filter and the level names |

Follow-ups:

- The walkthrough of Verify (above).
- The live rule count scans every product of the store, 500 at a time, on each change of the rules (debounced). Measure it on the 10,000-product store before stores that size use the rule builder.
- Settings → Locations: create, rename and deactivate locations, with their API routes.
- Data table column visibility; drag and drop reordering as an addition to the buttons.
- Bulk actions through bulk jobs instead of one request per product: not done in P2-WP7; see its follow-ups.

### P2-WP7 — Import and export

**Covers:** CAT-008, INV-006 · **Depends on:** P2-WP6 · **Spec:** [API design §6.2][api] · [Security §6.5][sec]

- [x] P2.7.1 — Bulk-job framework: `bulk_jobs`, progress, cancellation, result and error files, retention, concurrency cap per store
- [x] P2.7.2 — Product CSV format with a documented template; streaming parser; row validation; dry run
- [x] P2.7.3 — Importer: upsert by handle and SKU; images by URL through the hardened outbound fetcher; partial-failure report
- [x] P2.7.4 — Product export with filters; inventory export and import
- [x] P2.7.5 — Admin: import wizard, export dialog, job list
- [x] P2.7.6 — Request-forgery corpus for the fetcher
- [x] Verify — 1,000 products with 3,000 variants import in under two minutes locally; re-importing creates no duplicates; private addresses are refused

Notes:

- **The `bulk` module** owns `tenant.bulk_jobs` (`0012_bulk_jobs.sql`) and its files in object storage, and reaches products, media and stock only through `CatalogTransfer`, `MediaImports` with `MediaAccess`, and `InventoryTransfer`, each exported by its module's `index.ts` and provided by its worker module. The S3 adapter moved from the media module to `runtime/storage/s3-object-storage.ts`, which both modules use; it gained streamed reads and multipart writes. The format and the job's life are in `apps/api/src/modules/bulk/README.md`.
- **Routes.** `POST /bulk-jobs` (idempotency key required) answers `201` with the job, and for an import a pre-signed `PUT` for the file; `POST /bulk-jobs/{id}/start` answers `202`. API design §6.2 said `202` for the creation itself and had no `start`; it is updated. Each kind needs its own permission (`products:write` to import products, `inventory:write` to import stock, the `read` permissions to export); the routes need `products:read`.
- **Concurrency cap and resuming.** A job is claimed under a per-store advisory lock, at most two running per store; one over the cap is enqueued again 15 s later. An import records its position in the unit of work of each product it writes, so a retry starts after it; an export starts again. A cancelled running job stops between products. No transaction stays open while a job streams its file or fetches an image: each step is its own unit of work.
- **Dry run** writes each product in a unit of work that is rolled back, so it reports what the import would do, plan limit and handle conflicts included; images are fetched and checked but not stored.
- **Images.** An image already in the library is reused, by checksum (`0013_media_checksum_index.sql`, built concurrently in its own migration as the migration lint requires). `Image IDs` name library images directly. URLs go through the hardened fetcher (`http` allowed for imports only); a refusal is reported on the row with its reason. Image inspection is shared with uploads (`media/application/judgement.ts`).
- **No duplicates on re-import.** Products are found by handle, variants by SKU, then by option values; a product that would not change is not written (`unchanged`), so it sends no events and moves no versions.
- **Exports** start with a byte order mark; a cell a spreadsheet would run as a formula gets a leading apostrophe, which an import takes back. The template is the header row, built in the admin from `PRODUCT_CSV_COLUMNS` and `INVENTORY_CSV_COLUMNS` in `@sb/contracts`; a test keeps them equal to the parser's columns.
- **Retention.** `scheduled.bulk_cleanup` (daily, 04:40 UTC) queues `bulk.cleanup` per store: jobs and their files are deleted 7 days after creation, a running job that has not moved for an hour is failed (`internal_error`), and a job queued for an hour is enqueued again, in case its first enqueue was lost.
- **The worker** now loads the catalog's use cases (with `BillingModule` and `CacheModule` for the plan limit), the catalog's variant listeners and stock filter, and inventory's registrations, so variants an import creates get their levels, as through the API.
- **Search.** An import changes many products; their events become one queue row per product (upserted), and the sync job is deduplicated per store with a 250 ms delay and reads up to 2,000 rows per run. That is from reading the code; the number of syncs per import was not measured.
- **Deviations.** The error report's problem texts are English sentences written by the API, not ICU messages; the admin's own text is externalized. `bulk_job.finished` (API design §11.2) is not emitted yet; it joins with its first consumer, notifications. `POST /products/bulk` was not built: the admin's bulk actions still send one request per product.
- **`@sb/core` gained `omit`**, used where an object drops fields, instead of unused destructured names.
- **Found while testing.** The job list's cells were rebuilt when the store's formatters loaded, which replaced the row's buttons under a click; the columns now depend only on the translations, and each cell reads its own hooks.
- **End-to-end** (testing strategy §6, "Import a product CSV"). A step of the journeys exports J2's product from the list and downloads the file: a header and twelve rows. It gives the product a new handle and title in the file. It checks the file in the import wizard (`Would create 1`), imports it, and finds the new product in the list with its twelve variants and price. It then imports the same file again without the check (`1 unchanged`), and the list still has one of each product. The job list follows every job to `Done`, and every step runs axe. The pass over the catalog screens now includes the job list and the four dialogs (product and stock imports and exports), with axe in both directions and right-to-left screenshots. These tests found that a product export's count said "rows" while counting products, which span a row per variant. Product exports now say "products"; stock exports, which write a row per level, still say "rows". The screen test that expected "100 rows" for a running product export now expects "100 products".
- Results:

  | Check | Result |
  | --- | --- |
  | Verify | `bulk.int.test.ts`, through the API and the worker against PostgreSQL, Valkey and RustFS: 1,000 products with 3,000 variants imported in 53.3 s, 53.7 s and 50.3 s over three runs (bound 120 s). Importing the same file again: 1,000 `unchanged`, still 1,000 products and 3,000 variants. Images at `http://127.0.0.1/…` and `http://169.254.169.254/…` were refused, and their rows are in the error report |
  | `pnpm test` | 15 of 16 packages passed. In `@sb/api`, `flag-rules.test.ts` ("is on for a stable share of stores", outside this change) timed out at 5 s while every package ran at once on a 3.8 GB machine; it passed alone three times, and `pnpm --filter @sb/api test` then passed 967 tests in 102 files. `@sb/admin` 139 tests (140 after the export count fix, run alone); `@sb/core` 150 |
  | `pnpm coverage:report` | Passed; `@sb/api` 88.5 % lines, 81.97 % branches, 83.78 % functions; `@sb/admin` 87.42 % lines, 72.58 % branches. The bulk module's repository joins the database adapters excluded from unit coverage (`bulk.int.test.ts` covers it). The exclusion of the S3 adapter still named its old path in the media module; it now names `runtime/storage/`. The modules' READMEs are excluded too: the coverage tool tried to parse them and logged an error for each |
  | `pnpm test:integration` | Passed; API 518 tests in 20 files (`bulk.int.test.ts` 8; the isolation, role × endpoint and audit suites cover the five new routes), `@sb/db` 53, `@sb/testing` 5 |
  | `pnpm lint` (with `KNIP_DISABLE_RAW_TRANSFER=1`), `pnpm typecheck`, `pnpm db:check` | Passed. `0012_bulk_jobs.sql` and `0013_media_checksum_index.sql` are applied locally |
  | `pnpm build`, `pnpm check:budgets` | Passed; the admin's initial JavaScript is 206.2 kB of 300 kB gzip |
  | `pnpm test:e2e` | 28 passed, on desktop and mobile. This includes the step that exports, imports and imports again and the pass over the new screens, with axe in both directions |
  | `pnpm api:diff` | No breaking change; the admin document has the new routes |
  | `pnpm security:audit`, `security:licenses`, `security:workflows` | Passed; the audit lists the `minimatch` advisories seen before, none from this change |
  | `pnpm security:code`, `security:secrets` | After the commit: Semgrep 0 findings in 567 files, after a `nosemgrep` with its reason on a test bed's user identifier that a hardcoded-username rule matched; gitleaks no leaks in 51 commits |

Follow-ups:

- `POST /products/bulk`: the admin's bulk actions (status, delete) as bulk jobs instead of one request per product.
- `bulk_job.finished` with notifications (P6): email the user who started a long import when it ends.
- The error report's problem texts in the store's language: rows carry codes, and the report is written from the message catalog.
- Measure how many search syncs a 1,000-product import causes, with the search-index throughput follow-up of P2-WP5.
- Imports of images by URL fetch one image at a time; fetch a few at once if large imports with images are slow.

---

## Phase 3 — Storefront and theme engine

Goal: every store has a fast, themed, searchable storefront at its own address.

### P3-WP1 — Theme SDK and document model

**Covers:** THM-002, THM-014 · **Depends on:** P2 · **Spec:** [Storefront §3–5][theme]

- [x] P3.1.1 — `packages/theme-sdk`: `defineTheme`, `defineSection`, `defineBlock`, and setting builders with inferred types
- [x] P3.1.2 — Template document schema; validation against a manifest; default resolution; limits
- [x] P3.1.3 — Manifest extraction at build time
- [x] P3.1.4 — Primitives: `Image`, `Money`, `Price`, `Link`, `RichText`; section and block wrappers carrying editor attributes
- [x] P3.1.5 — Loader contract and the tagged `storefront` data-client interface
- [x] P3.1.6 — Document migration hooks; lint rule restricting theme imports to the SDK
- [x] Verify — type-level tests for setting inference pass; a corpus of valid and invalid documents is accepted and rejected as expected

Notes:

- **Three entries** ([storefront §3.2][theme], `packages/theme-sdk/README.md`): `@sb/theme-sdk` for themes; `@sb/theme-sdk/document`, without React, for the API, the editor and the runtime (manifest, validation, resolution, migrations); `@sb/theme-sdk/runtime` for the storefront only (render context, loaders, the tagging client, `trustedHtml`, `SectionFrame`).
- **Settings** are frozen, serializable descriptors with a phantom type, so the manifest is plain JSON and a component's `settings` are inferred: a setting with a default is never null, choices are unions of their options, images and links arrive resolved, resource settings stay identifiers. `defineTheme` checks the whole theme (keys, bounds, defaults, `visibleIf`, block and section types, places, presets, limits, migrations) and throws `ThemeDefinitionError` with every problem.
- **Template documents**: a strict Zod schema; `validateTemplate` reports every problem with a JSON Pointer path and a code (storefront §5 rules 7–9, added). Limits come from `DEFAULT_TEMPLATE_LIMITS` (25 sections, 50 blocks; NFR-SCAL-06) and are a parameter, so a plan can lower them. `resolveTemplate` applies defaults and skips disabled, unknown and misplaced sections, reporting them.
- **Migrations**: document format upgrades (`TEMPLATE_UPGRADES`, none yet) run inside validation; a theme's `migrations` map instances between majors (`migrateInstance`), and the result is validated.
- **Manifest at build time**: `sb-theme-manifest <entry> <out> [--check]` loads the theme through Vite's experimental `runnerImport` ([tech stack §3.17][stack]); a test runs it in a child process.
- **Primitives** read a render context the runtime registers (`configureRenderContext`), because server components cannot read React context. `Link` renders an unsafe address as text and carries the preview token in draft mode; `RichText` takes only the `RichTextHtml` brand that `trustedHtml` makes.
- **Loader contract**: `runLoader` gives `loaded`, `failed` or `timed_out` (2 s by default, aborting the loader's signal); a component's `data` is `null` unless loaded. `tagStorefrontClient` records `product:`, `collection:`, `menu:` and `page:` tags for what a page read, a missing resource's by the identifier asked for (none when it was asked for by handle).
- **Lint rule** (P3.1.6): `createThemeConfig` in `@sb/config/eslint` allows a theme's source only `@sb/theme-sdk`, `react`, `react-dom` and relative imports; `packages/config/src/theme-imports.test.ts` runs it through ESLint. dependency-cruiser's theme rules are unchanged.
- **Found while testing**: `sourceWidths` listed 2,048 twice in the source set of an image wider than 2,048 px.
- **Deviations.** `s.color` stores hex only; references to a scheme's colors come with the base theme's color schemes (storefront §4 updated). `s.font` checks the format of an identifier until the curated catalog (P3.8.5). The data types (`StorefrontProduct`, …) are the SDK's own until the Storefront API contracts exist (P3-WP3). Sections and themes are named exports, since default exports are forbidden (storefront §3.1 updated). Prettier wrote the SDK's `src` and `test` folders once while the package was new.
- Results:

  | Check | Result |
  | --- | --- |
  | Verify | `pnpm --filter @sb/theme-sdk test`: the type-level tests (`src/inference.test-d.ts`) pass with no type errors; the corpus's 7 valid documents are accepted unchanged and its 24 invalid ones rejected with their exact issues, and a test checks that it covers every issue code. 126 tests; 100 % lines, functions and statements, 98.31 % branches (floor 90 %) |
  | `pnpm test` | All 16 packages passed (`@sb/theme-sdk` 126, `@sb/config` 57, `@sb/api` 967, `@sb/admin` 140); `pnpm coverage:report` passed. The first run failed: the manifest command's three tests, each starting Node.js processes, timed out at Vitest's 5 s while every package ran at once; they now have 30 s, their assertions unchanged |
  | `pnpm lint` (with `KNIP_DISABLE_RAW_TRANSFER=1`), `pnpm typecheck` | Passed |
  | `pnpm security:code` | The pull request's first run found two blocking Semgrep findings in the SDK. The first was a possible regular-expression denial of service on the section-type check: its pattern is anchored, each repetition starts with a hyphen, and the input is the theme author's. The second was `dangerouslySetInnerHTML` in `RichText`, which accepts only `RichTextHtml`. Both now carry a `nosemgrep` comment with its reason; Semgrep then found 0 in 596 files |
  | Not run locally | `pnpm test:integration`, `pnpm test:e2e`, `pnpm build` and the other security gates: the change adds a package nothing imports yet and touches no app. They passed in the pull request's checks |

Follow-ups:

- ~~P3-WP3: replace the SDK's data types with the Storefront API contracts, and implement `StorefrontClient` over them.~~ Done in P3-WP3.
- P3.8.5: check `s.font` values against the curated font catalog; scheme color references for `s.color` with the base theme's color schemes.

### P3-WP2 — Theme persistence and provisioning

**Covers:** THM-001, THM-003 · **Depends on:** P3-WP1 · **Spec:** [Data model §8][data]

- [x] P3.2.1 — Schema: `themes`, `theme_versions`, `theme_instances`, `theme_templates`, `theme_revisions`
- [x] P3.2.2 — Theme registry synchronization on deploy: versions and manifests
- [x] P3.2.3 — Provisioning step: install the default theme with its templates and section groups; backfill command
- [x] P3.2.4 — Admin API: catalog, instances, settings and templates (validated and versioned), publish
- [x] P3.2.5 — Event `theme.published`
- [x] Verify — an invalid template is rejected with path-level errors; publishing is atomic under concurrent requests

Notes:

- **Schema** (migration `0014_themes.sql`; [data model §3, §8][data] updated): `platform.themes` and `theme_versions` (with `default_templates`), which the runtime role may read and insert but never change; `tenant.theme_instances`, `theme_templates` and `theme_revisions` with forced row-level security and composite foreign keys. A working copy is a `draft` with `working_copy_of`, at most one per instance, deleted with it.
- **Registry sync** (P3.2.2): first-party themes are workspace packages of the build, so a process records each theme and version it ships (insert or nothing) the first time it needs the catalog, once; `pnpm platform themes install-default` does it first. A released version recorded with another manifest is logged and kept. Validation uses the packages the process ships, not the stored copy.
- **`themes/base` now, minimal**: a theme had to exist for provisioning, so `@sb/theme-base` 1.0.0 has four global settings, a header, a footer and a rich-text section, and every template type and section group as a document (`index` holds one section, the others none). P3-WP5 builds it out. `checkThemePackage` (`@sb/theme-sdk/document`) checks that a package has every template and that each is valid, and the catalog refuses one that is not. The package's `./package` entry has no React, for the API.
- **Admin API** ([API design §10.2][api] updated): the catalog, the library (install within `themes.max_instances`, which counts the library and not working copies; rename; delete a draft), settings and templates by `PUT` with `If-Match`, and publish. Problems come back with a path each (`settings.pageWidth`, `document.sections.hero.settings.alignment`, `templates.index.order[0]` when publishing). Rich text is sanitized on write. The published instance is edited only through its working copy, created on the first change with the instance's versions, so the `ETag` a client read stays valid ([storefront §12.4][theme] updated).
- **Atomic publishing**: every publish takes a per-store advisory lock, then locks the published row and the instance it publishes. Locking the published row alone deadlocked in the pull request's checks: under READ COMMITTED a publisher that waited for the row keeps its lock after the publish before it made the row a draft, and asked for the new published row while another publisher waited for that draft. Edits lock what they write for share. An edit of a draft that a publish made the published instance meanwhile is refused (`409`): the unit tests found that a template edit would otherwise have written into the published theme. `theme.published` and a `publish` revision commit with the change.
- **Backfill** (P3.2.3): `pnpm platform themes install-default <store> | --all`, audited (`themes.install_default_requested`, and `themes.default_installed` per store; [runbook][platform-cli] updated).
- **Deviations.** `DELETE /themes/{id}/templates/{key}` waits for alternate templates (P5, THM-010): without them every template is required. The registry sync runs in the process on first use, not as a separate deploy step, since the themes ship inside the API's build; not at start-up either, because no module reads the database before its first request (the HTTP tests start the API without one). `@sb/theme-sdk` declares `react` and `vite` as optional peer dependencies, so the API's production install does not pull in the manifest command's Vite. The document rules live in the module's `application/`, because domain code may import only `@sb/core`. The API image copies `themes/`.
- Results:

  | Check | Result |
  | --- | --- |
  | Verify | `themes.int.test.ts` (7 tests, PostgreSQL): a template with four problems answers `422` with `document.sections.hero.settings.alignment`, `document.sections.top.type`, `document.sections.gone.type` and `document.order[3]`, and stores nothing. Twelve concurrent publishes of two drafts leave exactly one published instance, with one `theme.published` per publish that happened. Eight concurrent publishes of one working copy: one succeeds, seven answer `409`, and the published settings are the working copy's |
  | `pnpm test` | All 17 packages passed (`@sb/api` 992, `@sb/theme-sdk` 128, `@sb/db` 81, `@sb/theme-base` 2); `pnpm coverage:report` passed (`@sb/db` functions 80.53 %, floor 80 %). Two earlier runs failed and were fixed: `@sb/db` fell below its functions floor until the theme tables got their schema test, and 70 API tests failed because the registry sync ran when the application started, which the HTTP tests do without a database |
  | `pnpm test:integration` | `@sb/db` 53 and `@sb/testing` 5 passed; `@sb/api` 627 of 628. The isolation suite, the role × endpoint matrix and the audit suite cover the 12 new routes; the platform CLI's test runs the backfill. The failure was the search suite's "within five seconds of product, stock and collection changes", which missed its five seconds under the full suite's load. It does not involve themes, and the search suite run alone passed twice. The pull request's first checks failed twice over: the publish deadlock (see Atomic publishing), and the audit suite, whose new scenarios spent the Admin API burst on the faster runner (`429`), so it now refills the buckets before each test as the isolation suite does. After the fixes, the themes and audit suites passed together, and the themes suite five more times |
  | `pnpm lint` (with `KNIP_DISABLE_RAW_TRANSFER=1`), `pnpm typecheck`, `pnpm db:check` | Passed |
  | `pnpm api:diff` | No breaking change; the admin document differs by the new routes |
  | `pnpm security:code`, `pnpm security:secrets` | Semgrep: 0 findings in 618 files; gitleaks: no leaks |
  | Not run locally | `pnpm test:e2e`, `pnpm build`, the container images (the Dockerfile now copies `themes/`) and the other security gates: no screen changed. They run in the pull request's checks |

### P3-WP3 — Storefront API: reading

**Covers:** API-002 · **Depends on:** P3-WP2, P2-WP5 · **Spec:** [API design §10.3][api]

- [x] P3.3.1 — Store resolution by host and by publishable key; public store profile
- [x] P3.3.2 — Catalog endpoints: products, product by handle, recommendations, collections, collection products with filters, facets and sorting
- [x] P3.3.3 — Theme endpoints: published settings and templates; drafts with a preview token
- [x] P3.3.4 — Authentication: service tokens for the first-party storefront; publishable keys; rate limits
- [x] P3.3.5 — Cache semantics: `ETag`, cache headers, cache tags in responses
- [x] P3.3.6 — Visibility rules: only active products and published content; tests proving drafts never leak
- [x] Verify — contract and isolation tests pass; latency meets NFR-PERF-03 on the large seeded store

Notes:

- **A new module, `storefront`**, above the modules it reads ([ADR-020](../adr/0020-storefront-api-module.md)). It owns `platform.publishable_keys` (migration `0015_publishable_keys.sql`) and the admission of requests; what shoppers may see is decided by `StorefrontCatalog` in the catalog and `ShownThemes` in themes, which cannot answer anything else. [API design §4, §8, §10.2, §10.3][api], [security §5.3, §6.2][sec], [data model §3][data] and [architecture §6.1, §6.3, §7.2][arch] are updated.
- **Credentials** (P3.3.1, P3.3.4): a service token names a host or a store, a publishable key its store, and a request carries exactly one. Tokens are HMAC-SHA256 with an audience and a key ring for rotation (`@sb/contracts/signed-token`; `STOREFRONT_SERVICE_KEYS`, `PREVIEW_TOKEN_KEYS`, required outside development). Keys are managed at `/admin/v1/stores/{storeId}/publishable-keys`, at most 20 per store, with an optional list of origins. A headless client is limited per store and address, unknown keys per address.
- **Catalog** (P3.3.2): unfiltered pages come from PostgreSQL; filters and facets from Meilisearch, whose identifiers are read again from the catalog, so a stale index never shows a draft. Without the engine, filters answer `503` and `facets` is `null`. A card's price is the lowest of all the product's variants, as in sorting, filters and the index.
- **Caching** (P3.3.5): weak `ETag` and `304`, `X-Cache-Tags`, and a `Cache-Control` by what the tags cover.
- **Theme SDK** (follow-up of P3-WP1): its data types are derived from the contracts, and `createStorefrontClient` makes the loader's client from the typed API client. `Image` uses the resized versions the API answers, whose addresses only the API can sign, so the render context no longer has an `imageUrl` builder. `description` became `descriptionHtml`.
- **Found while testing.**
  - A store's search sync read the index before creating it when its first change was to a collection (P2-WP5). On a new platform it then failed on every retry, and that store's changes stayed queued. It now creates the index first, and the in-memory engine of the unit tests refuses an index that does not exist, as Meilisearch does.
  - A cursor of a collection whose sort order the merchant changed meanwhile answered `500`; it is refused (`422`).
  - The NUL character in a path, a query or a cursor answered `500` on every surface that compares it in PostgreSQL; it is refused in `parseRouteInput` and `decodeCursor`. Request bodies are not checked for it.
- **Deviations.** Nothing issues preview tokens yet: the API verifies them, and the editor gets one with P5.1.3. The API keeps no cache of its own answers, so the 50 ms of NFR-PERF-03 for cached reads was measured on answers the caller already has (`304`); cached reads proper come with P3-WP4 and P3-WP9. The API's coverage excludes the two new database adapters, as it does the others; the integration tests run them.
- Results:

  | Check | Result |
  | --- | --- |
  | Verify: contract and isolation | `pnpm test:integration`: `@sb/api` 728, `@sb/db` 53, `@sb/testing` 5, all passed. Every response is checked against its contract; the isolation suite, the role × endpoint matrix and the audit suite cover the 12 new routes; `storefront.int.test.ts` (49) proves what never shows |
  | Verify: latency | `storefront-performance.int.test.ts`, 10,000 products of which 8,000 active, all in one collection, 95th percentile of 40 sequential calls on a developer machine. Uncached reads (≤ 200 ms): 12.5 to 107.9 ms in the full run, 137.7 ms at most in an earlier one (a filtered collection in the merchant's order). An unchanged product, `304` (≤ 50 ms): 22.5 ms. No load test was run |
  | `pnpm test` | All 17 packages passed (`@sb/api` 1,102, `@sb/contracts` 181, `@sb/theme-sdk` 132); `pnpm coverage:report` passed (`@sb/api` branches 80.92 %, `@sb/db` functions 80 %, both with a floor of 80 %) |
  | `pnpm lint` (with `KNIP_DISABLE_RAW_TRANSFER=1`), `pnpm typecheck`, `pnpm db:check` | Passed |
  | `pnpm api:diff` | No breaking change; the storefront document is new |
  | `pnpm security:code`, `security:secrets`, `security:audit`, `security:licenses` | Semgrep: 0 findings in 647 files, after one false positive got a `nosemgrep` comment with its reason (a check whether a header was sent); gitleaks: no leaks, neither in the history nor in this change's files, which were not committed yet. The other two passed |
  | Not run locally | `pnpm test:e2e`, `pnpm build`, the container images (the smoke test got the two new settings) and `security:workflows`. They run in the pull request's checks |

Follow-ups:

- ~~P3-WP4: make the typed client with a service token per request and the storefront's cache; resolve image and link settings of theme documents~~ Done in P3-WP4. The limit per shopper at the storefront moved to P3-WP9 (see P3-WP4's notes).
- ~~P3-WP6: `GET /menus/{handle}`, and `menus` in `createStorefrontClient`~~ Done in P3-WP6. P5: the same for pages, and the storefront password (P5.9.3).
- P3.7.2: facets by option name; the index has the values without their option.
- ~~P3-WP9: an API read cache, if the load test shows the need.~~ The load test is P3.10.4: moved to P3-WP10 (see P3-WP9's notes).
- The admin has no screen for publishable keys yet; no work package names one.

### P3-WP4 — Storefront runtime

**Covers:** SFR-001, SFR-002 · **Depends on:** P3-WP3 · **Spec:** [Storefront §6, §11][theme]

- [x] P3.4.1 — Host resolution with a cached host map and negative caching; redirect to the primary domain
- [x] P3.4.2 — Route table to template keys, with the data context of each route
- [x] P3.4.3 — Template renderer: theme registry with lazily loaded section modules, parallel loaders with timeouts, streaming, an error boundary per section
- [x] P3.4.4 — Layout: section groups, CSS variables from settings, fonts, `lang` and `dir`
- [x] P3.4.5 — Store states: unknown host, suspended and closed pages
- [x] P3.4.6 — Draft mode with preview tokens: no caching, `noindex`, framing restricted to the admin origin
- [x] P3.4.7 — A test enforcing that public routes do not read cookies or headers on the server
- [x] Verify — two seeded stores render differently by host; an unknown host returns the platform 404; a failing section does not break its page

Notes:

- **Request flow** (P3.4.1, P3.4.5): `proxy.ts` resolves the host through a host map (`stores/host.ts`), then `decideRoute` (`stores/routing.ts`) picks the answer:
  - a platform page the proxy writes itself;
  - a 308 redirect to the primary domain;
  - or a rewrite into one of two route trees, `/live/{storeId}/…` and `/draft/{storeId}/{token}/…`, each with its own root layout, so `<html lang dir>` follows the store.

  The host map keeps answers 30 s and unknown hosts 10 s, shares one lookup among concurrent requests, and serves a known store up to 5 min while the API fails. Platform pages: unknown host 404, suspended 503, closed 410, no theme ("opening soon") 503, the API unreachable 503. [Storefront §6.1, §11][theme], [security §6][sec] and [API design §10.3][api] are updated.
- **Data** (P3-WP3's follow-up): `data/store-api.ts` is the typed client of the Storefront API's contracts. It signs a service token per request (`STOREFRONT_SERVICE_KEYS`, a new setting of the storefront, with `ADMIN_URL`). `data/http-cache.ts` keeps published answers by their `Cache-Control` and revalidates them with `If-None-Match`; drafts bypass it. The theme and template answers gain `images`: the store's library images their image settings name, so visibility stays the API's to decide (`ShownThemes.imageIds`). Link settings resolve to the handles of products and collections shoppers can see.
- **Rendering** (P3.4.2 to P3.4.4): `render/routes.ts` maps UX §8's paths to template keys and cache classes. `render/page-data.ts` reads, upgrades and validates templates; an invalid document renders empty and is logged. `render/sections.tsx` starts every loader at once, each within the SDK's 2 s budget. Each section gets a `Suspense` and a `catchError` boundary, plus a `try` around its own component. Global settings become `--sb-<kebab-case key>` custom properties, emitting only values that cannot leave their declaration.
- **Draft mode** (P3.4.6): `?preview=<token>` renders the draft. Its headers are `private, no-store`, `noindex, nofollow`, `frame-ancestors` the admin's origin and `no-referrer`. A refused token gets a "preview has expired" page. Live pages refuse framing.
- **P3.4.7**: `public-routes.test.ts` follows the imports of both route trees, the base theme and the SDK included. It fails on `next/headers`, `cookies()`, `headers()`, `draftMode()` and `connection()`.
- **Deviations.**
  - Pages are rendered on every request (`force-dynamic`) until P3-WP9's shared cache.
  - The registry loads a theme lazily, whole, not section by section.
  - Alternate templates wait for a resource's `template_suffix`, which no work package adds yet.
  - Blogs, articles, policies and content pages answer 404 until P5; the cart and password routes are reserved.
  - Fonts are named in CSS variables only (P3.8.5 loads them).
  - The limit per shopper at the storefront moved to P3-WP9: it needs the client's address as the load balancer or CDN reports it.
  - **A 404 inside a store needs JavaScript to show its content.** The answer is 404 and the theme's `404` template renders inside the store's layout. But Next.js 16 server-renders an error shell for a page-thrown `notFound()`, and ignores a status on a proxy rewrite, so the content arrives in the response's payload and is drawn on the client. This falls short of NFR-COMP-02 for 404 pages only.
  - The local imgproxy port moved to 8081 in a git-ignored `.env` on this machine, because another program held 8080. Nothing committed changed.
- **Found while testing.** The storefront's container smoke test expected 404 for a store host while the API was unreachable; that is now 503, because the store cannot be known. The test now checks the stores domain itself (404) and a store host (503).
- Results:

  | Check | Result |
  | --- | --- |
  | Verify: two stores by host | `e2e/tests/storefront.spec.ts`, desktop and mobile. Two stores are created through the API with different home templates, one English, one German. Each host shows its own heading and `lang`, with a header section, `frame-ancestors 'none'` and no axe violations. By hand, the seeded `demo-lamps` (en) and `demo-tees` (de) render their own themes |
  | Verify: unknown host | The platform 404 (`lang="en"`, `dir="ltr"`, axe) in the end-to-end tests, and in the container smoke test for the stores domain |
  | Verify: a failing section | `render/sections.test.tsx` renders pages with React's server renderer. A section that throws, one whose child throws, and one whose loader fails each leave the other sections rendered; shoppers see nothing in its place, draft mode a placeholder. Loaders run in parallel |
  | `pnpm test` | All 17 packages passed (`@sb/storefront` 103, `@sb/api` 1,103); `pnpm coverage:report` passed (`@sb/storefront` 98.9 % of lines, 94.4 % of branches, floor 90 %). The request scope and the pages' glue (`render/request.ts`, `render/store-page.tsx`) are excluded from coverage like `src/app`; the end-to-end tests cover them |
  | `pnpm test:integration` | `@sb/api` 729 passed, run with one worker on a machine with 3 GB of memory |
  | `pnpm test:e2e` | 34 passed, desktop and mobile |
  | `pnpm lint` (with `KNIP_DISABLE_RAW_TRANSFER=1`), `pnpm typecheck` | Passed, run package by package because the whole run ran out of memory on this machine. Knip found the Tailwind PostCSS plugin unused in the catalog once the storefront dropped Tailwind; it is removed |
  | `pnpm build`, `pnpm check:budgets` | Passed; the admin's initial JavaScript is 208.2 kB of 300 kB |
  | Container image | The storefront image builds, and `.github/scripts/smoke-test-image.sh storefront` passes with the two new settings |
  | `pnpm api:diff` | No breaking change; the storefront document gains `images` |
  | `pnpm security:code`, `security:secrets`, `security:audit`, `security:licenses`, `security:workflows` | Semgrep flagged a fixed list of CSS units written as a regular expression; it is now a set, and the scan finds nothing. The others passed |

Follow-ups:

- ~~P3-WP9: render a store's 404 page on the server (NFR-COMP-02), for example by resolving routes before rendering; a limit per shopper at the storefront.~~ Not done in P3-WP9: the 404 page moved to P3-WP10, the limit per shopper to P0-WP8 (see P3-WP9's notes).
- P3-WP8: split the theme registry by section if the JavaScript budget asks for it.
- P5: alternate templates (`template_suffix`), redirects before 404, and the routes of pages, blogs, articles and policies.

### P3-WP5 — Reference theme

**Covers:** SFR-003, SFR-006, SFR-010, THM-003, I18N-002 · **Depends on:** P3-WP4 · **Spec:** [Storefront §14][theme] · [UX §8][ux]

- [x] P3.5.1 — `themes/base`: theme definition, global settings, two style presets, design tokens
- [x] P3.5.2 — Layout sections: announcement bar, header (logo, menu, search, cart), footer
- [x] P3.5.3 — Home sections: hero, featured collection, collection list, image with text, rich text, multi-column
- [x] P3.5.4 — Product template: gallery, price, availability-aware variant picker with URL synchronization, quantity, buy buttons (connected in P4), description, recommendations
- [x] P3.5.5 — Collection, collection list, search, page, policy and 404 templates
- [x] P3.5.6 — Theme translations; locale-aware money, date and number formatting; right-to-left verified
- [x] P3.5.7 — Theme playground route rendering every section and preset
- [x] Verify — accessibility checks pass on every template; visual baselines are recorded for desktop and mobile in both text directions

Notes:

- **The theme** (P3.5.1): `@sb/theme-base` 1.1.0, additive to 1.0.0 (storefront §13).
  - Global settings in three groups: colors (background, surface, text, accent, text on the accent), typography (font scale, heading scale and weight) and layout (page width, section spacing, corner radius).
  - Two style presets, `classic` (the defaults) and `midnight` (dark).
  - Four color schemes a section can choose: `default`, `surface`, `inverse` and `accent`. `src/theme.test.tsx` checks that every scheme of both presets meets AA contrast.
  - The design tokens are in `src/styles/base.ts`: they read the `--sb-*` properties the runtime makes of the settings and map them to the roles components use. Every rule uses logical properties.
  - The type is the system font stack until P3.8.5's catalog.
- **Sections** (P3.5.2 to P3.5.5): 17 sections, each with presets and an empty state.
  - Layout: announcement bar, header and footer. The header has the logo or the store's name, a menu with submenus (`<details>`, so it works without JavaScript), search and cart, and a drawer on narrow screens.
  - Home: hero, featured collection, collection list, image with text, rich text and multi-column.
  - Product: `product-main` holds blocks the merchant orders: title, price, variant picker, quantity, buy buttons, description and text. Recommendations are their own section.
  - Collection banner and products, collection grid, search, page and not-found. Every template document of the package uses them; policy and page share `main-page`.
- **Product form** (P3.5.4): the only client component (`src/client/product-form.tsx`). The server renders every price, image and text and passes them in, so nothing is formatted in the browser.
  - The picker marks values that are sold out with the other options as chosen, and disables combinations that do not exist.
  - `?variant=<id>` picks the variant when the page loads, and a new choice replaces the parameter without adding a history entry.
  - The buy form posts to `/cart/add`, which the cart answers from P4.
- **SDK additions**, all additive:
  - `css` and `styles` on themes and sections: one stylesheet per theme version, which the layout puts in the head outside every `Suspense` boundary, so pages are styled without JavaScript.
  - `locales`, `defaultLocale` and `translator<typeof en>()`, with keys checked against the source catalog when the theme compiles. `defineTheme` refuses catalogs whose keys differ.
  - The `Form` primitive, which keeps forms on the store's paths and carries the preview token.
  - `currentStore()`, for a header without a logo.
  - `route` in a section's props.
  - `Price`'s `from` for products whose variants' prices differ.
  - `storefront.collections.all()`.
  - A sample store in `@sb/theme-sdk/runtime` (`sample.ts`) for the playground and themes' tests.
- **Text and formatting** (P3.5.6): the theme ships an English catalog (`locales/en.json`). The storefront formats it with `use-intl` in the store's locale and time zone (`render/theme-text.ts`), so ICU numbers, plurals and dates follow the store (I18N-002); money goes through `Money` and `Price`. A store whose language the theme lacks reads English. The pseudo-locales `en-XA` and `ar-XB` pseudo-localize the English catalog: longer text and right to left, without translations.
- **Playground** (P3.5.7): `/playground/<theme>/<locale>/<style>` renders every section with each of its presets, and `…/templates/<key>` each default template. Both use the storefront's own renderer over the sample store, and `?data=empty` renders them without data. It answers only in development and test, only on the stores domain itself: the proxy and the page both check (`PLAYGROUND_ENABLED`). Its answers are `noindex` and `no-store`.
- **Visual baselines**: `pnpm --filter @sb/e2e test:visual` takes the screenshots in the Playwright container of the version the package uses, so every machine renders the same pixels. It runs against `pnpm dev`, and `-- --update-snapshots` rewrites the baselines. They are in `e2e/visual/baselines/`: 40 images, covering eight templates and two presets, desktop and mobile, both directions. CI compares them from P3.10.3.
- **Deviations.**
  - The theme ships English only, as the platform does today; other languages are added as catalogs with the same keys.
  - No section shows a date yet. Blogs and articles, which do, come in P5; date formatting is tested on the storefront's theme text.
  - The base theme's tests and the API's tests of provisioning read the version from the package instead of `1.0.0`.
- Results:

  | Check | Result |
  | --- | --- |
  | Verify: accessibility | `e2e/tests/theme.spec.ts` runs axe on every template and on every section with its presets, in both style presets and both directions, with data and empty. It runs on a provisioned store's product, home, collection list and search pages too, desktop and mobile; all passed |
  | Verify: visual baselines | 40 baselines recorded; a fresh `test:visual` run against them: 40 passed |
  | Product page | The end-to-end test picks variants on a real store. The address follows the choice and opens on it. A sold-out variant disables the button, and a combination that does not exist cannot be picked |
  | `pnpm test` | `@sb/theme-sdk` 152, `@sb/theme-base` 42, `@sb/storefront` 125, `@sb/i18n` 955, `@sb/api` 1,103 passed; `pnpm coverage:report` passed for every package (`@sb/theme-base` 98.0 % of lines, floor 70 %; `@sb/storefront` 99.1 %) |
  | `pnpm test:e2e` | 47 of 48 passed in the full run. J2 (desktop), in the admin and not changed here, timed out while the development server compiled the product page. The three tests after it in the serial block did not run. `journeys.spec.ts` run again: 12 passed |
  | `pnpm lint` (with `KNIP_DISABLE_RAW_TRANSFER=1`), `pnpm typecheck` | Passed, package by package for memory; the manifest check reports `manifest.json` up to date |
  | `pnpm --filter @sb/storefront build` | Passed, with the playground route built but closed outside development and test |
  | `pnpm test:integration` | Only the themes module's, whose test changed: 7 passed against the containers. The full run was not repeated |

Follow-ups:

- P3.10.3: compare the visual baselines in CI; a keyboard-only journey on the reference theme.
- P3.8.5: the theme's fonts from the curated catalog.
- P4: connect the buy buttons to the cart.
- `journeys.spec.ts` J2 timed out once while the development server compiled a page; quarantine it if it happens again (testing strategy §9).

### P3-WP6 — Navigation and theme settings in the admin

**Covers:** CNT-001, THM-004 · **Depends on:** P3-WP2 · **Spec:** [UX §3–4][ux] · [Storefront §4][theme]

- [x] P3.6.1 — Schema `menus`, `menu_items`; Admin API; default menus created at provisioning
- [x] P3.6.2 — Menu editor: nested items, reordering, link picker
- [x] P3.6.3 — Schema-driven form generator for every setting type (reused by the editor in P5)
- [x] P3.6.4 — Online store → Themes: current theme, theme settings form, publish, view store
- [x] Verify — a color or menu change is visible on the storefront within five seconds of publishing

Notes:

- **Menus** (P3.6.1) live in the `content` module, which the module map gives them; its README describes the rules.
  - Tables: `tenant.menus` and `tenant.menu_items` (migration `0016_menus`), with forced row-level security and composite foreign keys. An item's parent and its menu cascade on delete.
  - Links take the SDK's link shape: an address, `home`, `search`, `collections`, or a product, collection, page or blog by identifier. A check constraint holds which columns each type needs.
  - Limits: three levels, 200 items and 50 menus a store (`422` `too_deep` or `too_many` at the item's path; `409` for the 51st menu).
  - `PUT` replaces a menu whole at the version read, and its items get new identifiers.
  - Provisioning creates `main-menu` (Home, Catalog) and `footer` (Search). Their titles are English constants, as the default location's name is.
- **Events.** `menu.created` and `menu.deleted` were added beside the catalog's `menu.updated`, all three with `menuId` and `handle`; API design §11 and the module map have them.
- **Storefront API.** `GET /storefront/v1/menus/{handle}` (handle or identifier) resolves every item's link to an `href`. An item whose product or collection shoppers cannot see is left out with its children. Page and blog links are accepted and stored, but left out until P5 has pages. The theme SDK's `menus.get` calls it.
- **Base theme 1.2.0.**
  - The header and footer read the store's `main-menu` and `footer` when no menu is chosen; until now they showed built-in links.
  - The `menu` settings got an `info` text.
  - The catalog names the editor's setting groups (`groups.*`) and color schemes (`colorSchemes.*`); the theme's test requires a key for each.
- **The menu editor** (P3.6.2).
  - Items move earlier or later, under the item before them, or out of their parent, with buttons that work from the keyboard and say what they do. There is no drag and drop: the buttons cover every move, and a drag-and-drop layer can come with the visual editor's (P5).
  - The link dialog edits an item's title and link. Products and collections are chosen with their pickers, a new `CollectionPicker` beside the `ProductPicker`. Pages and blogs are not offered until P5.
  - The products and collections linked are shown by title, read with the new `ids` filter of the admin's product and collection lists (at most 100, comma-separated).
- **The settings form** (P3.6.3).
  - `apps/admin/src/themes/settings-form.tsx` builds a field for every setting type from a schema of the manifest. It is controlled, so the visual editor can reuse it for sections and blocks.
  - It reads the manifest through `SettingDescriptor` and `ManifestSettings`, new in `@sb/contracts`, because the admin reads only the contracts. A test of the theme SDK parses a setting of every builder with them, and compares their alignment, spacing and video-host lists with the SDK's.
  - `visibleIf` and groups are followed. Labels come from the theme's catalog in the merchant's language, through the new `GET /admin/v1/stores/{storeId}/themes/{id}/manifest`; `ThemePackage` gained `locales` and `defaultLocale` for it.
  - Values are checked in the form as the API will check them (`settings-values.ts`), and the API's `422` paths land on their fields.
  - `font` is a text field until the curated catalog (P3.8.5), and `page` and `blog` settings say they come later.
- **Online store → Themes** (P3.6.4).
  - It shows the published theme with "Unpublished changes" or "Published", and its settings form with the style presets. Saving goes to the working copy at the version read, with the save bar and the reload-or-overwrite conflict banner. "Publish" asks first.
  - The theme library is listed but not acted on: installing, renaming, deleting and publishing a draft have their API routes and get screens with the editor (P5).
  - "View store" opens the primary domain through the new `VITE_STOREFRONT_URL` (`http://{domain}:3000` in development, `https://{domain}` in builds).
- **Elsewhere.** The handle helpers moved from the catalog module to `@sb/core` (`handleFromTitle`, `handleWithNumber`, `nextFreeHandle`), so menus share them. `idsFilter` keeps its key optional in requests.
- **Five seconds.** The storefront renders every request until P3-WP9's shared cache, so a saved menu or a published setting shows on the next request. The invalidation worker storefront §8 describes, for `menu.*` among other events, comes with that cache.
- **End-to-end tests.** `e2e/tests/online-store.spec.ts` is the Verify step. The journey that runs axe and right to left over the admin's screens now covers Menus, a new menu and Themes. Its switch back to English matched any right-to-left combobox and found the Themes page's "Style preset" as well; it names the switch exactly now.
- Results:

  | Check | Result |
  | --- | --- |
  | Verify | `e2e/tests/online-store.spec.ts`, desktop and mobile, through the admin's screens against `pnpm dev`. The accent color changed in Online store → Themes, saved and published, and an item of the main menu renamed and saved. The storefront showed the color 1.4 s after "Changes published" on both viewports, and the menu 2.0 s (desktop) and 1.6 s (mobile) after "Menu saved", reloads included: within five seconds. Both passed |
  | `pnpm test:e2e` | Full run: 46 of 50 passed. The axe and right-to-left journey failed on both viewports at its last step, the language switch's locator above, after every screen had passed axe in both directions. The two tests after it in the serial block did not run. After the fix, `journeys.spec.ts` alone: 12 passed |
  | Visual baselines | `pnpm --filter @sb/e2e test:visual`: 40 passed; base 1.2.0 changed no image |
  | `pnpm test` | Package by package: `@sb/admin` 174, `@sb/api` 1,136, `@sb/contracts` 208, `@sb/core` 153, `@sb/i18n` 1,129, `@sb/theme-sdk` 154, `@sb/theme-base` 43, `@sb/storefront` 125, `@sb/db` 86 passed. `pnpm coverage:report` passed for every package. The API's branches stood at 79.6 % against a floor of 80 % until tests of the menu races and of the menu bodies' mapping were added; they are at 80.2 % now. The admin's branches are at 76.1 % (floor 70 %) |
  | `pnpm test:integration` | `@sb/api` 786, `@sb/db` 53 and `@sb/testing` 5 passed against the containers |
  | `pnpm lint` (with `KNIP_DISABLE_RAW_TRANSFER=1`), `pnpm typecheck`, `pnpm db:check` | Passed. Knip first found 13 exports nothing imported; they are module-private now |
  | `pnpm api:diff`, `pnpm openapi` | No breaking change in any document. The recursive menu schemas generate (`MenuItem`, `MenuItemInput`, `StorefrontMenuItem`), and `ids` is an optional parameter |
  | `pnpm security:code`, `security:secrets`, `security:audit`, `security:licenses` | Semgrep: 0 findings in 723 files; gitleaks: no leaks; the audit reports only advisories below the blocking severity, in dependencies this change does not touch; licenses: all permitted |
  | `pnpm build` | The admin, the storefront and the API built. `pnpm check:budgets`: the admin's initial JavaScript is 214 kB of 300 kB gzip |
  | Not run locally | `security:workflows` and the container images. They passed in the pull request's checks |
  | Pull request's end-to-end job | The first run failed one test: `storefront.spec.ts` (mobile) could not set up its merchant because the Auth API answered `429` to its sign-in. The new spec adds sign-ins, and CI ran fast enough to pass the limit of 5 a minute per IP. The e2e helper `support/merchant.ts` now waits as long as `Retry-After` says, for at most a minute in all, and sends again. Seven sign-ups at once against `pnpm dev`: three answered `429`, were sent again 30 s later, and all seven succeeded. `online-store`, `storefront` and `theme` specs on both viewports: 30 passed |

Follow-ups:

- ~~P3-WP9: the storefront's shared cache, with the invalidation worker for `menu.*` and `theme.published` (storefront §8); P3-WP6's end-to-end test then measures the five seconds through it.~~ Done in P3-WP9.
- P5: screens for the theme library (install, rename, delete, publish a draft), page and blog links in the link dialog and settings form, and drag and drop in the menu editor beside the buttons.
- P3.8.5: the `font` setting becomes a picker of the curated catalog.

### P3-WP7 — Storefront search and filtering

**Covers:** SFR-004, SFR-005 · **Depends on:** P3-WP5 · **Spec:** [Architecture §11][arch]

- [x] P3.7.1 — Storefront API search and suggestion endpoints
- [x] P3.7.2 — Collection page: facets, sorting, pagination, filter state in the URL, database fallback when search is unavailable
- [x] P3.7.3 — Search page and a keyboard-accessible predictive-search component
- [x] P3.7.4 — Canonical and `noindex` rules for filtered and paginated views
- [x] Verify — filter, sort and search pass end to end on the seeded catalog; NFR-PERF-07 is met

Notes:

- **Storefront API** (P3.7.1).
  - `GET /storefront/v1/search` takes the words, the collection products' filters and `facets`, a sort (relevance without one) and offset cursors bound to all of them.
    - `total` is the engine's estimate, and pages stop at 1,000 results (`SEARCH_RESULTS_MAX`).
    - The engine answers identifiers, outside any unit of work. The cards are read from the catalog in its order, so a product hidden since it was indexed is never shown, though the estimate may still count it.
  - `GET /storefront/v1/search/suggest` answers up to `limit` (1 to 10, default 4) products from the engine, and published collections whose titles hold every word, from the database.
  - Both answer `503` while the engine is down, are `private, max-age=30`, and are tagged with what they show.
- **Option filters.** The filters gained `option`, written `Name:Value` with `\` and `:` in the name escaped (`optionFilterValue` in the contracts). Values of one option match any, different options all, names case aside. The facets gained `options`.
  - Documents carry `option_pairs` for it, and `sort` became the first ranking rule, so a sorted search is strictly in order. Meilisearch compares filter strings case aside, and its facets merge values that differ only in case.
  - Documents written before this have no `option_pairs`: `pnpm platform search reindex --all` once after the release (runbook updated).
- **Collection page** (P3.7.2).
  - Every choice lives in the address. The SDK reads it with `readListing` and writes it with `listingUrl`: `sort`, `available`, `vendor`, `productType`, `tag`, `option`, `minPrice` and `maxPrice` (as the store's locale writes amounts), and `cursor`.
  - `RouteContext.query` gives loaders every value of each parameter; `RenderContext.currency` gives the store's currency for prices.
  - The theme's filter form is a GET form of the page, so it works without JavaScript. Each filter applied is a link that removes it.
  - Pages are cursors, so "Next page" goes forward and "First page" goes back to the start; there are no numbered pages.
  - The fallback is the SDK client's. When the API refuses filters with `503`, it asks again without filters, facets and cursor, and the page shows the collection in its own order from the database, with a notice. A refused cursor (`422`, as after the merchant reorders) asks again from the first page.
- **Search page and predictive search** (P3.7.3).
  - The search page shows the count, the filters, the results or why there are none, and a notice while search is unavailable.
  - Predictive search goes through the store's own host: `/search/suggest` is a route of the storefront that asks the API and answers suggestions ready to show, with formatted prices, store paths, a thumbnail and a sentence to announce. So the browser formats nothing and holds no credential.
  - `usePredictiveSearch` comes from a new SDK entry, `@sb/theme-sdk/client`, which the theme import rule now allows (engineering standards §1). It asks once typing pauses, keeps its answers for the page's life, and never shows an answer to words left behind.
  - The theme's field is a WAI-ARIA combobox with a grouped listbox: the arrow keys move with focus in the field, Enter opens the suggestion or searches, and Escape closes, then clears.
  - It is in the search form, which the header now opens as a disclosure (no script needed), the search page and the 404 page.
- **Search engines** (P3.7.4). A collection whose address has a listing parameter is `noindex, follow`, with the collection as its canonical URL. An unfiltered collection names itself, and search pages are `noindex, follow`.
  - The other pages' canonical URLs are P3.8.1's.
  - Absolute addresses need the stores' scheme and port, which pages cannot read from the request. They come from two new storefront settings, `STORES_SCHEME` and `STORES_PORT` (`http` and 3000 in development and test, `https` and none otherwise).
- **SDK and theme.**
  - The SDK gained `storeMoney` and `formatMoney` for price labels, and the listing field helpers.
  - `PREVIEW_PARAMETER` moved to a module of its own, so the client entry shares it without the primitives.
  - Base theme 1.3.0: `collection-products` and `main-search` gained "Products per page" and "Show filters and sorting".
- **"The seeded catalog."** CI does not run `db:seed`. So the end-to-end Verify (`e2e/tests/search.spec.ts`) builds its catalog through the Admin API: four products, two vendors, an option, and a collection. NFR-PERF-07 is timed on the large seeded store of P2-WP2 in `src/storefront-performance.int.test.ts`, at the API: the origin the requirement names. The storefront route adds one request on the same network.
- **Module rules.** The option value codec lives in `@sb/core` (`optionFilterValue`, `parseOptionFilterValue`), because the search domain may import only core; the contracts re-export it. The listing's types sit in the SDK's `data/types.ts`, so the data client and the route context do not import each other.
- Results:

  | Check | Result |
  | --- | --- |
  | Verify: filter, sort and search | `e2e/tests/search.spec.ts` against `pnpm dev`, desktop and mobile: 8 passed. It builds four products with two vendors and an option, and a collection, through the Admin API, and waits for the worker to index them. Then it filters by vendor, option and price and sorts from the collection's form, with each choice in the address and removable. It finds "lantren", sorts and empties a search, and opens a suggestion with the arrow keys and Enter. It also checks `noindex, follow` and the canonical URL, and runs axe on the filtered collection, the search page and the open suggestions |
  | Verify: NFR-PERF-07 | `storefront-performance.int.test.ts` on the large seeded store, 100 iterations a read. p95 of instant search: suggestions 26.9 to 39.4 ms (a first word, a word and a half, a mistyped word, ten of each), a page of results 76.7 ms, results by relevance with a typo 74.8 ms. All within 100 ms. Also timed: a search with facets and filters 30.9 ms, a search by price 87.9 ms, a collection filtered by options 94.1 ms |
  | `pnpm test:e2e` | Full run: 45 of 58 passed. Six failed and seven did not run because the API and worker restarted mid-run: I reformatted API files while `pnpm dev` was watching (`ECONNREFUSED 127.0.0.1:4000` at 22:22–22:23). Rerun of the four specs it touched (`journeys`, `online-store`, `search`, `storefront`) on both viewports, with nothing edited meanwhile: 36 passed |
  | Visual baselines | `pnpm --filter @sb/e2e test:visual`: 16 of 40 differed, exactly the collection and search templates and the every-section pages, in both directions on both viewports. Every page with the new header search matched. The screenshots were checked and the "Filters" summary given its ▾ marker. Baselines updated (`--update-snapshots`), then compared again: 40 passed |
  | `pnpm test` | Package by package: `@sb/api` 1,151, `@sb/admin` 174, `@sb/contracts` 215, `@sb/core` 160, `@sb/i18n` 1,130, `@sb/theme-sdk` 191, `@sb/theme-base` 53, `@sb/storefront` 145, `@sb/config` 57, `@sb/db` 86, `@sb/ui` 52, `@sb/api-client` 20, `@sb/telemetry` 43, `@sb/testing` 1 passed. `pnpm coverage:report`: every package passed. The API's branches are at 80.27 % (floor 80 %), the theme SDK's at 97.2 % (floor 90 %) |
  | `pnpm test:integration` | `@sb/api` 820 (24 files), `@sb/db` 53 and `@sb/testing` 5 passed against the containers |
  | `pnpm lint` (with `KNIP_DISABLE_RAW_TRANSFER=1`), `pnpm typecheck`, `pnpm db:check` | Passed. dependency-cruiser first found the search domain importing the contracts and an import cycle in the SDK through types; both fixed as above |
  | `pnpm api:diff`, `pnpm openapi` | No breaking change; the storefront document gained `/storefront/v1/search` and `/storefront/v1/search/suggest` |
  | `pnpm security:code`, `security:secrets`, `security:audit`, `security:licenses` | Semgrep: 0 findings in 735 files; gitleaks: no leaks. The audit reports only advisories below the blocking severity (minimatch, moderate and low), in dependencies this change does not touch. Licenses: all permitted |
  | `pnpm build` | The admin, the storefront and the API built. `pnpm check:budgets`: the admin's initial JavaScript is 214.1 kB of 300 kB gzip |
  | Not run locally | `security:workflows` and the container images: they run in the pull request's checks |
  | Pull request checks, first run | Two failed. End to end: the search spec's wait for indexing saw "0 results" for 30 s. Its first visit came before the worker had indexed, and that answer is fresh for 30 s (`private, max-age=30`), so the storefront kept serving it. Locally the first visit compiled the page long enough for the indexing to finish first. The wait now allows for one answer's freshness (75 s, in a 90 s test); the spec then passed 8 of 8 locally. Unit tests: the admin's products list test did not find its table within Testing Library's 1 s default. It has failed this way on `main` too (runs 49221608048 and 49650668712). The admin's tests now wait up to 5 s (`asyncUtilTimeout`) and pass 174 of 174. The integration tests, lint, static analysis, builds and the three container images passed |

Follow-ups:

- After the release: `pnpm platform search reindex --all` in every environment, so documents gain `option_pairs` (runbook).
- P3.8.1: canonical URLs and the rest of the metadata for every other page.
- ~~P3-WP9: the shared cache for search and filtered views ("public, short-lived"); the suggestion route's answers are kept by the browser only until then.~~ Done in P3-WP9: their answers are kept 30 seconds in the shared cache, and their pages 30 seconds at the CDN.
- P3.10.2: the predictive search field is the theme's second client component; its JavaScript counts against the per-template budget.

### P3-WP8 — SEO and media performance

**Covers:** SFR-008 · **Depends on:** P3-WP5 · **Spec:** [Storefront §6, §14][theme]

- [x] P3.8.1 — Metadata: titles and descriptions with store defaults, canonical URLs, Open Graph
- [x] P3.8.2 — Structured data: organization, website with search action, product with offers, breadcrumbs
- [x] P3.8.3 — `sitemap.xml` (index and chunked maps) and `robots.txt` reflecting the store's state
- [x] P3.8.4 — Image delivery: responsive sources, modern formats, lazy loading, prioritized largest image, placeholders
- [x] P3.8.5 — Font strategy: curated self-hosted fonts with subsets per script
- [x] Verify — structured data validates; Lighthouse SEO is at least 95 on the reference theme

Notes:

- **Metadata** (P3.8.1). Every page's metadata comes from the platform (`render/metadata.ts`): the title `"{title} – {store}"` (the home page the store's name), a description from the SEO description, else 160 characters of the text cut at a word, else a sentence in the store's language, the canonical URL, Open Graph and Twitter cards with the widest image up to 1,200 pixels, and robots.
  - **Deviation: store defaults.** The store-level default title, description and social image belong to Online store → Preferences (P5), where the merchant sets them; until then the store's name stands in. The resources' own SEO fields are used.
  - Next.js writes `og:type` only for the types it knows, so a product page renders `og:type` `product` and `product:price:*` itself, and React hoists them into the head.
  - A request reads each product or collection once for the metadata, the structured data and the page (`render/shared-reads.ts`).
- **Structured data** (P3.8.2). `Organization` and `WebSite` with a `SearchAction` on the home page; `Product` with brand, category, images and one `Offer` per variant, with the price as a decimal (`decimalAmount`, new in `@sb/core`); `BreadcrumbList` on product, collection and collections pages. Typed with `schema-dts`; escaped for a `<script>` (`<`, `>`, `&`, U+2028, U+2029).
  - The validator's remaining warnings are optional fields: GTIN (the Storefront API carries no barcode yet), `priceValidUntil`, reviews and ratings (P6+), and product groups for variants. A product without an image cannot have the merchant-listing rich result: the validator reports its missing `image` as an error, which only an image fixes.
- **Sitemaps and robots** (P3.8.3). The Storefront API gained `GET /sitemap` (counts) and `GET /sitemap/{resource}` (pages of 5,000 handles by identifier). The store's host answers `/robots.txt`, `/sitemap.xml` and `/sitemap/{pages|products-N|collections-N}.xml`.
  - **Deviation: a third route tree.** Next.js treats any path ending in `/sitemap.xml` as a metadata route, so a folder of that name inside the store trees is unsafe. The proxy rewrites the crawler files to `app/seo/[store]/…`, always live; the public-routes test covers it.
  - "The store's state": suspended, closed and unready stores never reach them, because the proxy answers its platform page (503, 410). There is no password flag yet; `robots.txt` will reflect it when the password page arrives.
- **Images** (P3.8.4). Responsive sources, lazy loading and the prioritized largest image were in place since P3-WP4; this adds the placeholder: one color per image, close to its average.
  - The worker asks imgproxy, which already decodes images within its limits, for the image squeezed into one PNG pixel and reads it (`infrastructure/png-pixel.ts`, node:zlib only), after inspection and after imports by address. Migration `0017` adds `tenant.media.placeholder_color`; the Storefront API's images carry `placeholder`; `Image` paints it behind the image. Images inspected before this have none until they are uploaded again.
  - **Deviation: modern formats.** WebP only: imgproxy's open-source edition cannot write AVIF (tech stack §3.14).
  - **Deviation: the preload.** React already preloads an eager image of high priority, so `Image` adds nothing. Because each section streams in its own boundary, that preload reaches the head only when the section is ready before the head is sent; otherwise it arrives with the section, as the end-to-end test records. P3-WP9's cache makes pages ready sooner.
- **Fonts** (P3.8.5). The curated catalog (`FONT_CATALOG` in `@sb/contracts`): the device's sans-serif and serif, and twelve families from Fontsource's variable packages, for Latin, Cyrillic, Greek, Arabic and Hebrew. The SDK accepts only its identifiers (`not_an_option` otherwise), and the admin's `font` field is a picker.
  - The storefront serves the files itself from `/fonts/`, named after their content and cached as immutable; `scripts/fonts.ts` copies them before `dev` and `build`, and the container image copies `public/`. The layout declares the faces of the fonts the global settings choose, each subset with its Unicode range, preloads the upright face of the store's script, and follows a font that lacks the store's script with the catalog's font for it.
  - **License.** The fonts are OFL-1.1, which the license policy did not allow; `tools/ci/src/policy.ts` gains a reviewed exception for `@fontsource-variable/*` only. The copy step puts each family's license beside its files.
  - Base theme 1.4.0: "Text font" and "Heading font", both the device's sans-serif by default, so existing stores look the same; the `midnight` preset uses Inter and Fraunces.
- **Local runs beside the live deployment.** Ports 3000 and 4000 on this machine serve the live deployment, so the end-to-end tests, visual baselines and Lighthouse ran against development servers on 3100 (storefront) and 4100 (API), with `e2e/support/urls.ts` pointed there for the run only and the admin's proxy aimed at 4100. Nothing committed changes.
- **Follow-up carried:** P3-WP4's "split the theme registry by section if the JavaScript budget asks for it" waits for the storefront's budgets in P3-WP10. Answered there: not needed, every template loads 147 KB of its 170 KB.
- **Checks.** The isolation suite's fixture gained `resource` (`products` in both stores), so its completeness gate covers `GET /storefront/v1/sitemap/{resource}`. Knip is told the font packages are used (`knip.json`): the storefront resolves them by name at run time.
- Results:

  | Check | Result |
  | --- | --- |
  | Verify: structured data validates | `e2e/tests/seo.spec.ts`, desktop and mobile: 6 passed. On a store built through the Admin API, with a product that has an uploaded image and a collection, the JSON-LD of the home, product and collection pages has the expected types and no error from `@adobe/structured-data-validator` 1.7.1 against schema.org 30.1. The spec also checks titles, descriptions, canonical URLs and Open Graph, `robots.txt` and the sitemaps, and the image's placeholder color against the uploaded image's (within 16 a channel) with its preload. The validator's warnings, all optional fields, are listed above |
  | Verify: Lighthouse SEO | Lighthouse 13.9.0, `--only-categories=seo`, headless Chromium 1255, on that store's home, product and collection pages of the reference theme: **100, 100, 100** |
  | Sitemaps on the large store | `demo-large`: the index lists `products-1` and `products-2`; 5,000 and 3,000 entries in 0.34 s and 0.19 s on the development server; `products-3` answers 404 |
  | `pnpm test:e2e` | Full run: 64 passed, desktop and mobile (13.5 min) |
  | Visual baselines | 36 of 40 matched; the 4 that differed are exactly every-section in the `midnight` preset, which now uses Inter and Fraunces, in both directions on both viewports. Checked, updated, compared again: 4 passed. The default preset's pages are unchanged, so the new font settings' defaults change nothing |
  | `pnpm test` | `@sb/api` 1,167, `@sb/admin` 174, `@sb/contracts` 222, `@sb/core` 169, `@sb/i18n` 1,141, `@sb/theme-sdk` 192, `@sb/theme-base` 53, `@sb/storefront` 190, `@sb/config` 57, `@sb/db` 86, `@sb/ui` 52, `@sb/api-client` 20, `@sb/telemetry` 43, `@sb/testing` 1, `@sb/ci` 97, `@sb/infra` 63, `@sb/generators` 11 passed. The first API run failed the isolation suite's completeness gate on the new sitemap route; fixed as above. `pnpm coverage:report`: every package passed (`@sb/api` branches 80.3 %, floor 80 %; `@sb/storefront` 98.4 % of lines) |
  | `pnpm test:integration` | `@sb/db` 53 and `@sb/testing` 5 passed. `@sb/api`: 821 of 823; the two failures were the search index's 5-second waits (`search.int.test.ts`), in a module this change does not touch, while the machine also ran the live deployment. The file alone, twice: 6 of 6 passed. The media test now checks the color imgproxy measures; the storefront test the sitemap routes |
  | `pnpm lint` (with `KNIP_DISABLE_RAW_TRANSFER=1`), `pnpm typecheck`, `pnpm db:check` | Passed, package by package |
  | `pnpm build`, `pnpm check:budgets` | Passed; the storefront build copies 105 font and license files. The admin's initial JavaScript is 214.2 kB of 300 kB gzip |
  | `pnpm api:diff`, `pnpm openapi` | No breaking change; the storefront document gained the sitemap routes and `StorefrontImage.placeholder` |
  | `pnpm security:code`, `security:secrets`, `security:audit`, `security:licenses` | Semgrep: 0 findings, and 0 in the 52 changed source files scanned by name. Gitleaks: no leaks. The audit reports only minimatch advisories below the blocking severity. Licenses: 830 packages permitted, the fonts under the new exception |
  | Not run locally | `security:workflows` and the container images: they run in the pull request's checks |

### P3-WP9 — Caching and invalidation

**Depends on:** P3-WP4 · **Needs decision:** D4 (for P3.9.6) · **Spec:** [Storefront §8][theme] · [Architecture §9][arch]

- [x] P3.9.1 — Shared cache backend for the storefront, common to all instances
- [x] P3.9.2 — Tagging in the data client for every resource type
- [x] P3.9.3 — Invalidation worker: events to tag revalidation; `CdnProvider` port with purge
- [x] P3.9.4 — CDN cache policy per cache class; host in the cache key; no caching of responses that set cookies
- [x] P3.9.5 — Stampede protection; hit-ratio metric per store
- [x] ~~P3.9.6 — Submit `STORES_DOMAIN` to the Public Suffix List~~ Moved to P5-WP7 (P5.7.7), which also waits for D4
- [x] Verify — a price change is visible within five seconds (NFR-PERF-10); two hosts with the same path never share a cache entry

Notes:

- **The shared cache** (P3.9.1). `apps/storefront/src/data/shared-cache.ts` keeps Storefront API answers in Valkey, the API's own, which the storefront now reaches through a new required setting, `VALKEY_URL`. `ioredis` joins the storefront as a server-external package. An answer is kept with its tags and the moment, by Valkey's clock, the instance looked it up before asking the API. One Lua script reads the answer, its tags' latest invalidation and the clock in one round trip. The key layout and both sides' scripts are in a new `@sb/contracts/shared-cache`, which the worker shares. Answers live an hour and invalidations two.
  - What tags cover is served without asking until a tag is invalidated, or for five minutes as a backstop, then asked again with `If-None-Match`. Lists and filtered views are served for their 30 seconds.
  - While Valkey is unreachable, each instance falls back to its old in-process cache (`http-cache.ts`), which never serves what tags cover without asking. Storefront §8.1 describes all of it.
- **Tags** (P3.9.2). The API already names every answer's tags (P3.3.5); the data client now keeps answers under them. Every resource type the Storefront API serves is tagged: store, theme, product, collection, menu. Pages and articles join with their routes in P5.
- **The invalidation worker** (P3.9.3). The `storefront.invalidate_cache` subscriber in the API's worker maps each event to its tags (`application/cache-invalidation.ts`). Stock reaches its variant's product, read in the event's unit of work. After the commit, a `storefront-cache.invalidate` job on the new `storefront-cache` queue marks the tags in Valkey, then calls `CdnProvider.purge` with the store's tag.
  - **New event: `store.updated`** v1, for a change of a store's name, time zone or language through Settings → General or the store's profile. Before it, nothing announced what shoppers see of a store.
  - **Deviation: the `CdnProvider`.** Its first adapter is `NoCdn`, which purges nothing: no CDN may be chosen yet (D3, D4, P0-WP8's note). Its owner is the `storefront` module, not `themes` and `catalog`: the invalidation worker lives there. System architecture §13 is updated.
- **The CDN policy** (P3.9.4). The proxy sends every live page's `Cache-Control` by its cache class (`src/stores/cache-policy.ts`):
  - public: `s-maxage=300, stale-while-revalidate=60`;
  - search, suggestions and sorted, filtered or paged collections: `s-maxage=30`;
  - the cart: `private, no-store`;
  - all public pages: `max-age=0` and `Cache-Tag: store:{id}`.

  Next.js keeps a `Cache-Control` the proxy set on a dynamic page, which a production build showed. Development mode always answers `no-store`. Public routes set no cookie: the public-routes test now fails on `Set-Cookie` and `cookies.set`. The data cache's keys hold the store, and the CDN's key is the host, path and query.
  - **Deviation: page tags.** The CDN keeps a page under its store's tag only. A page's other tags are known while it streams, after its headers left, so every invalidation also purges the store at the CDN. That is correct, though coarse for a busy store; finer tags wait for the CDN (D3).
  - **Deviation: rendered segments** (system architecture §9) are not cached. Renders read their answers from the shared cache, and pages are still rendered on every request at the origin. Next.js's own segment cache would need Cache Components, a change of rendering model the load test (P3.10.4) can justify or not.
- **Stampedes and the metric** (P3.9.5):
  - concurrent requests of one instance share one call to the API;
  - across instances, one holds a three-second lock while it asks, and the others wait up to a second for its answer, or serve the answer it replaces when only the backstop ran out;
  - `sb.storefront.cache.lookups` counts lookups by `sb.store_id` and `sb.cache.result` (`hit`, `revalidated`, `stale`, `miss`, `bypass`), and the hit ratio is `hit` over all lookups.
- **P3.9.6 moved to P5-WP7** (P5.7.7), by the product owner's decision of 2026-12-18. Submitting `STORES_DOMAIN` to the Public Suffix List needs the domain, which waits for D4, as custom domains do, and it is an outward-facing request to a third party.
- **Carried follow-ups, not done here:**
  - **The store's 404 page rendered on the server** (P3-WP4) moves to P3-WP10, the quality gates. Next.js ignores a status on a rewrite, so it needs routes resolved before rendering, which is unrelated to caching.
  - **The limit per shopper at the storefront** moves to P0-WP8: it needs the client's address as the load balancer or CDN reports it (D3).
  - **An API read cache** (P3-WP3) moves to P3-WP10, whose load test can show the need.
- **The live deployment** at shop.dbstudio.ir needs `VALKEY_URL` in the storefront's settings before it runs this change: Valkey database 1, as the API's. Nothing was deployed.
- **Local runs beside the live deployment.** As in P3-WP8: development servers on 4100 (API and worker), 3100 (storefront) and the admin with `API_PROXY_TARGET` at 4100, with `e2e/support/urls.ts` pointed there for the run only. Nothing committed changes.
- Results:

  | Check | Result |
  | --- | --- |
  | Verify: a price change within five seconds | `e2e/tests/caching.spec.ts`, desktop and mobile: a product page is loaded twice, so the second comes from the shared cache, then the price is changed through the Admin API, and the page shows the new price within five seconds of the change. After the runs, the development Valkey held 60 answers, and the API had answered 84 storefront reads for the far more the page loads needed. After the change it revalidated the product with `304` |
  | Verify: two hosts, one path | `e2e/tests/caching.spec.ts`, desktop and mobile: two stores with a product at the same path, `/products/same-lamp-…`, loaded alternately three times each: every page shows its own store's product and carries its own store's `cache-tag`. Unit tests: the data cache's keys hold the store, and two stores' answers to the same API address get different Valkey keys |
  | The worker end to end | `storefront-cache.int.test.ts`: 3 passed. A price change and a store's new name reach their tags in Valkey within five seconds through the outbox, the subscriber and the job, and the storefront's lookup script then finds an answer kept before the change stale |
  | Headers of a production build | `next build` and `next start` on 3100: home, product (also with `?variant=`), 404 and `robots.txt` answer `public, max-age=0, s-maxage=300, stale-while-revalidate=60`; search, suggestions and a sorted collection answer `s-maxage=30`; all with `cache-tag: store:{id}`; the cart and a preview answer `private, no-store`; no page sets a cookie |
  | `pnpm test:e2e` | Full run: 68 passed, desktop and mobile (13.9 min), P3-WP6's five seconds for a menu and a color now through the shared cache |
  | `pnpm test` | `@sb/api` 1,184, `@sb/storefront` 217, `@sb/contracts` 226 passed; the other packages are unchanged. `pnpm coverage:report`: every package passed (`@sb/api` branches 80.27 %, floor 80 %; `@sb/storefront` 97.4 % of lines) |
  | `pnpm test:integration` | `@sb/api`: 826 passed (25 files), the new `storefront-cache.int.test.ts` among them. `@sb/db` and `@sb/testing` are unchanged and were not run |
  | `pnpm api:diff` | No change to any OpenAPI document: events and the shared cache are not routes |
  | `pnpm security:code`, `security:secrets`, `security:audit`, `security:licenses` | Semgrep: 0 findings in the tracked files. Scanned by name, the 45 changed source files gave 2, both in test files that `.semgrepignore` excludes: a lock token compared in the in-memory fake, and the e2e password that predates this change. Gitleaks: no leaks. The audit reports only the minimatch advisories below the blocking severity. Licenses: passed, `ioredis` (MIT) already in use |
  | `pnpm lint` (with `KNIP_DISABLE_RAW_TRANSFER=1`), `pnpm typecheck` | Passed, package by package. ESLint asked for an injected source of the lock tokens (an `IdGenerator`); knip found one needless export |
  | Not run locally | The container images, whose storefront smoke test now sets `VALKEY_URL`, `security:workflows`, the visual baselines (no page renders differently) and `pnpm check:budgets` (the admin is unchanged). They run in the pull request's checks |

### P3-WP10 — Storefront quality gates

**Covers:** SFR-007 · **Depends on:** P3-WP7, P3-WP8, P3-WP9 · **Spec:** [Testing §5.7][test] · [NFR §1][nfr]

- [x] P3.10.1 — Lighthouse CI budgets for home, product and collection pages
- [x] P3.10.2 — JavaScript budget per template (NFR-PERF-06)
- [x] P3.10.3 — Visual-regression suite and a keyboard-only journey for the reference theme
- [x] P3.10.4 — Load baseline with k6 for cached and uncached rendering
- [x] P3.10.5 — Sampled real-user Core Web Vitals collection

Carried in from P3-WP9: render a store's 404 page on the server (NFR-COMP-02; P3-WP4's notes), and an API read cache if the load test shows the need (P3-WP3's follow-ups).
- [x] Verify — budgets are enforced in CI; the baseline report is stored

Notes:

- **The quality suite** (`e2e/playwright.quality.config.ts`, `pnpm test:quality`) runs against a production build. A setup project creates one store with eight products with images, a collection and a home page that features it, then:
  - **JavaScript per template** (P3.10.2): every script a template's page loads in a phone-sized browser, gzip-compressed, within 170 KB (NFR-PERF-06), for the home, product, collection, collections, search, cart and 404 pages. Each loads the same six files, 147,180 bytes: Next.js and React, the router, the theme's two client components and the reporter of Core Web Vitals.
  - **Lighthouse CI** (P3.10.1): the home, product and collection pages, three runs each on Lighthouse's simulated phone and network, each metric's median judged. LCP at most 2.5 s, CLS at most 0.1, total blocking time at most 600 ms and accessibility at least 0.9 fail; a performance score under 0.9 warns. It runs in the image of the new `lighthouse` stage of `tools/ci/scanners.Dockerfile` (Lighthouse CI 0.18, Chrome 159), which Dependabot keeps current.
  - **Deviation: total blocking time.** Lighthouse simulates a phone from a trace recorded on the machine's own CPU, and on this two-CPU development server the same page measured between 150 and 1,365 ms, run to run. INP's lab counterpart therefore fails above 600 ms, which catches a heavy script, rather than at the 200 ms of a good score, which no page held on every run. INP itself is measured in the field (P3.10.5). The 200 ms are reconsidered once CI's machines have given a few weeks of numbers.
  - **Deviation: the JavaScript budget is not in `BUDGETS`** (`tools/ci/src/policy.ts`, P0-WP6's follow-up). That check reads a Vite manifest, and every storefront template renders through one Next.js route, so the build cannot tell them apart. The browser measures what each template's page loads.
- **CI.** A new job, Storefront quality budgets, builds the storefront with turbo, starts the API with its worker and the storefront with `WEB_VITALS_SAMPLE_RATE=1` (`.github/scripts/start-servers.sh`), runs `pnpm test:quality` and keeps `e2e/.quality/` as an artifact. It is a required check in `.github/rulesets/main-checks.json`; the ruleset on GitHub changes when it is applied again (P0-WP6's notes). The visual baselines are compared on every merge to `main` by a workflow of their own, `.github/workflows/visual.yml`, against the development servers they were taken from: it is not a required check, because pull requests do not run it, and `repository.test.ts` holds every job of `ci.yml` to be one.
- **Keyboard only** (P3.10.3, `e2e/tests/keyboard.spec.ts`), desktop and mobile: the first Tab reaches the skip link, which moves focus into `main`; then, with keys only, the menu (the drawer on a phone) to the catalog, a collection and a product, a variant chosen with the arrow keys and reflected in the address, the cart button, and a search from the header's disclosure. Every stop must show a focus indicator, on the element or on a card or picker around it.
- **Load baseline** (P3.10.4): `pnpm load:storefront` runs `e2e/load/storefront.k6.js` in the image of the new `k6` stage of the scanners' Dockerfile against `demo-large`: 10 page views a second of cached pages and 2 a second of product pages not requested before, each for a minute. The baseline is stored in `docs/operations/load-baseline.md`: time to first byte at p95 123 ms cached and 122 ms uncached, against NFR-PERF-02's 600 ms, with no failure. **The API read cache** (P3-WP3's follow-up) is therefore not built.
- **Real-user Core Web Vitals** (P3.10.5): `useReportWebVitals` of `next/web-vitals` (no new dependency) in one live page view out of `WEB_VITALS_SAMPLE_RATE` (default 0.1), decided once per view with `crypto.getRandomValues`. Each measurement goes with `navigator.sendBeacon` to the store's own `/web-vitals`, with the metric's name, value, rating and path and nothing that identifies the shopper. The route validates it and records it in OpenTelemetry histograms by store, metric, rating and template (infrastructure §8). It is `private, no-store`, the proxy's cache class says so, and previews send nothing. The merchant-facing performance view reads them later.
- **The store's 404 page on the server** (carried in; NFR-COMP-02). P3-WP4's note was wrong: Next.js 16.5.1 keeps the status of a proxy rewrite, which a production build showed. The proxy now decides before rendering (`livePage` in `stores/routing.ts`): an unknown path, and a product, collection or page the Storefront API does not show, are rewritten with status 404 to a new `missing` route, which renders the theme's 404 template on the server. The resource is asked through the shared cache, so the page's own loader finds the answer there; a lookup that fails or takes over 2 seconds lets the page render as before. A new end-to-end test reads the 404 page of three missing paths with JavaScript turned off.
- **The first flush** (found by Lighthouse). Each section's content arrived in its own streamed boundary, which React reveals with a script, so with a cold cache a page showed nothing without JavaScript and the product page's LCP was 2.8 s. The renderer now waits up to 250 ms for the sections' data before the first flush (`render/sections.tsx`): a section whose data is in renders inline. Product LCP fell to about 1 s.
  - **Deviation: a section can still stream though its data is in.** Past 3,200 bytes, React's server components send the rest of a tree as a later chunk, and the HTML renderer waits for it at the section's `Suspense` boundary. The product's recommendations, a collection's products and the search results are sent that way, a few milliseconds later in the same response. The boundary stays: only there does React contain an error thrown deep in a section on the server, which P3-WP4's test requires. Without JavaScript, such a section stays hidden (NFR-COMP-02); a fix needs React or Next.js to change, and is a follow-up.
  - **The footer moved** when such a section arrived after the first paint: CLS 0.25 on the collection page. The base theme's `main` now fills at least the screen (`min-block-size: 100vh`), so the footer starts below the fold and a late section moves nothing a shopper sees. A style change, so no new theme version (themes/base/README.md); twelve visual baselines of short templates (list of collections, page, policy) were taken again, only taller.
- **Local runs beside the live deployment**, as in P3-WP9: the API with its worker on 4100, a production storefront on 3100 and the admin with `API_PROXY_TARGET` at 4100. The suites now take the addresses from `SB_E2E_API_URL`, `SB_E2E_ADMIN_URL` and `SB_E2E_STORES_PORT` (`e2e/support/env.ts`), so nothing is edited for a run. This machine's Chromium never fires `requestAnimationFrame`, which React's reveal script needs, so the Playwright suites ran in the Playwright image of the same version (`mcr.microsoft.com/playwright:v1.65.2-noble`, `--network host`).
- Follow-ups:
  - React or Next.js: content of a section past 3,200 bytes of server-components output still streams and needs JavaScript (above).
  - Total blocking time: a 200 ms gate once CI's numbers allow it.
  - P0-WP8: run the load baseline on staging-sized machines; the CDN-hit half of NFR-PERF-02 needs a CDN.
  - `journeys.spec.ts`, "the admin screens pass axe": 1.1 min of its 1.5 min on this machine, and once out of time (above). Make it faster or split it (testing strategy §9).
- Results:

  | Check | Result |
  | --- | --- |
  | Verify: budgets enforced in CI | The Storefront quality budgets job and its required check, as above. Locally, against the production build: the quality suite 10 passed (setup, seven templates within 170 KB at 147,180 bytes, the beacons and the refusal); `lighthouse.ts` exit 0, medians home LCP 957 ms, TBT 541 ms, CLS 0; product 955 ms, 235 ms, 0; collection 894 ms, 231 ms, 0; accessibility 1.0 everywhere; the home page's performance score warned at 0.86. Not run in CI yet: the pull request runs it |
  | Verify: the baseline report is stored | `docs/operations/load-baseline.md`; every k6 threshold passed (601 cached and 121 uncached requests, 0 failed) |
  | Visual regression | 40 passed in the Playwright image against a development storefront, after the 12 short templates' baselines were taken again |
  | `pnpm test:e2e` | Against the production storefront in the Playwright image, before the theme's `min-block-size`: 74 passed (11.6 min), the no-JavaScript 404 test and the keyboard journey among them. After it: 72 passed, 1 failed, 1 did not run (14.0 min). The failure was "the admin screens pass axe" on mobile, out of time at 1.5 min; the admin is unchanged. The journeys file alone then passed 12 of 12, that test in 1.1 min |
  | `pnpm test` | `@sb/storefront` 237 passed (94.2 % of lines), `@sb/theme-base` 53, `tools/ci` 97 |
  | Lint, type check | ESLint and `tsc` in `@sb/storefront`, `@sb/theme-base`, `@sb/e2e` and `tools/ci`; the root ESLint, Prettier, dependency-cruiser and knip over the repository: passed. depcruise first failed on the k6 script's imports of k6's own modules, which now sit outside its scan |
  | Security | `security:workflows` (zizmor): no finding. `security:secrets`: no leak in 89 commits. `security:code` (Semgrep): 0 findings in 770 tracked files; the new files are untracked until committed, so the pull request's run is their first |
  | Not run locally | The whole-repository `pnpm lint`, `pnpm typecheck` and `pnpm test` (this machine runs them package by package), the API's tests (the API is unchanged), the integration tests, the container images and both new CI jobs: the pull request runs them |

---

## Phase 4 — Cart, checkout, payments and orders

Goal: a shopper can buy; a merchant can fulfill and refund — with exact money, no duplicate orders and no overselling. Gate: **M1 Alpha**.

### P4-WP1 — Money and totals engine

**Covers:** CRT-002, CHK-005 · **Depends on:** P3 · **Spec:** [Commerce flows §2][flows] · [Testing §5.2][test]

- [x] P4.1.1 — `Money` operations: add, multiply, allocate by largest remainder; currency exponent table; formatting
- [x] P4.1.2 — `packages/pricing`: the totals pipeline as pure functions returning the full breakdown, stamped with `calculation_version`
- [x] P4.1.3 — Golden vectors, including the documented worked example
- [x] P4.1.4 — Property tests for the invariants; currencies with zero, two and three decimal places
- [x] P4.1.5 — Lint rule forbidding arithmetic on amount fields outside the money and pricing packages
- [x] Verify — branch coverage of the pricing package is at least 95%

Notes:

- **The new package** `packages/pricing` (`@sb/pricing`) depends only on `@sb/core`, as dependency-cruiser's rule from P0 already expected. Its README lists the modules.
- **Money operations** (P4.1.1): `addMoney`, `subtractMoney`, `sumMoney`, `multiplyMoney` and `allocateMoney`, all exact on `bigint`; a result past the largest exact integer or a mix of currencies throws, as a defect of the caller. Two parts of the task were done earlier and are not repeated: the currency exponent table is `@sb/core`'s `currency.ts` (P0-WP1), and formatting is `@sb/i18n`'s `createFormatters` (P0.5.2) and the theme SDK's `Money` (P3-WP1).
- **The engine** (P4.1.2): `calculateTotals` returns every line's subtotal, discount shares, net, tax lines and total, the shipping line, each discount's amount and target, the tax lines per rate, and the totals, with `calculationVersion` 1. Expected failures are a `Result`. Where §2 left a choice, the rules are now written in commerce flows §2.2.1: ties go to the earlier line; targeted fixed amounts are allocated by what is left of each line; several inclusive rates share the contained tax in proportion to the rates; `discount_total` includes free shipping and `shipping_total` is the rate before it.
- **Golden vectors** (P4.1.3, `totals.test.ts`): the worked example of §2.3 in a tax-exclusive store (9778) and a tax-inclusive one (8148), every amount checked; JPY with a targeted percentage rounded per line (100 where one rounding of the sum would give 99) and a non-taxable line; KWD with a fixed amount capped at its line, free shipping and two inclusive rates; targeted before order-level whatever the given order, with a largest-remainder tie; tax at exactly half a unit; a percentage that rounds to nothing on one line; shipping alone; and 16 refused inputs.
- **Properties** (P4.1.4, `totals.property.test.ts`, fast-check, 100 carts each): non-negative whole amounts in the cart's currency; every discount allocated exactly and every line's net its subtotal less its shares; every total the sum of its parts; the same output for the same input; inclusive and exclusive tax within one minor unit for one rate. Carts mix JPY, USD and KWD, up to six lines, three discounts and three rates. `money.test.ts` also checks that allocation sums exactly and keeps each share within one unit of its exact share.
- **The lint rule** (P4.1.5): `AMOUNT_ARITHMETIC_RESTRICTIONS` in `@sb/config/eslint`, part of every package's `no-restricted-syntax`. It refuses `amount`, or a name ending in `Amount`, as an operand of arithmetic, compound assignment, `++`, `--`, unary minus or a `Math` function; comparisons, copies and formatting stay allowed. `createConfig({ computesAmounts: true })` lifts it, in `@sb/pricing` only. Its one hit in the repository was `Math.abs` in `@sb/core`'s `decimalAmount`, which now drops the sign as text, as `@sb/i18n`'s formatter does.
- **Deviation: the "money package"** of P4.1.5 is not exempt. `@sb/core`'s `money.ts` holds the type and parsing only, and needed no exemption once `decimalAmount` changed.
- **Coverage.** The first run gave 93.3% of branches: every miss was a fallback of an indexed access that no input reaches. The engine now pairs items with their shares (`allocateBy`), which removed them, and one golden vector covers the last real branch. No line is excluded from coverage.
- Results:

  | Check | Result |
  | --- | --- |
  | Verify: branch coverage of the pricing package at least 95% | `pnpm --filter @sb/pricing test`: 69 passed; statements, branches, functions and lines 100% |
  | `@sb/config` | 81 passed (the rule's 24 cases among them); branches 100% |
  | `@sb/core` | 169 passed; branches 99.04% (floor 95%) |
  | ESLint | Every package, one at a time: no error |
  | `tsc`, Prettier, dependency-cruiser, knip | Passed |
  | Not run locally | The whole-repository `pnpm lint`, `pnpm typecheck` and `pnpm test` (this machine runs them package by package), the integration and end-to-end tests: no app code changed |

### P4-WP2 — Cart

**Covers:** CRT-001, CRT-003, CRT-005 · **Depends on:** P4-WP1 · **Spec:** [Commerce flows §3][flows] · [Storefront §9][theme]

- [x] P4.2.1 — Schema: `carts`, `cart_lines`; hashed tokens; expiry and cleanup job
- [x] P4.2.2 — Storefront API: create, read, add, update and remove lines; note, attributes, line properties — responses carry totals and availability per line
- [x] P4.2.3 — Validation: purchasable variant, stock according to policy, quantity and line limits
- [x] P4.2.4 — Storefront: cart cookie on the store domain, same-origin cart routes, `useCart` with optimistic updates, cart drawer and cart page, cart-count island
- [x] P4.2.5 — Recalculation on read; notices when a price or availability changed
- [x] Verify — add, update and remove pass end to end; the cart survives a reload; concurrent updates to one cart stay consistent

Notes:

- **Schema** (P4.2.1): migration `0018_carts.sql`, `tenant.carts` and `tenant.cart_lines`, and the nightly `scheduled.cart_cleanup`. A line also keeps what the shopper last saw (price, availability, titles), which data model §6 did not have. `cart_lines.variant_id` has no foreign key, so that a deleted variant leaves a line that can say so; `carts.customer_id` gets its key with customers (P4-WP3).
- **Corrected before the merge** by migration `0020_cart_amounts.sql`: the price a line keeps was an `integer`, so a product above 2,147,483,647 minor units, an ordinary price in some currencies, answered 500 when added. It is now `bigint`, with an integration test at the catalog's highest price. The migration also adds the `pii` tags the `carts` table lacked.
- **Cart routes** (P4.2.2): `CART_ROUTES` in `@sb/contracts`, apart from the Storefront API's reading routes because they are never cached. The token travels in `X-Cart-Token`. `Idempotency-Key` works on added lines but not on `POST /carts`, whose answer holds the token.
- **Purchasable quantity** (P4.2.3) is counted over all the cart's lines of a variant. A shopper can always lower a quantity, also of a line no longer sold.
- **Notices** (P4.2.5) are told once by the API; the storefront's browser code keeps them until dismissed. Totals have no taxes, shipping or discounts before P4-WP4 and P4-WP5, and the page says that shipping and taxes come at checkout.
- **Storefront** (P4.2.4): four same-origin endpoints in the route tree `app/shopper`, the only one that touches a cookie. `useCart` in `@sb/theme-sdk/client`; base theme 1.5.0 with the count, the drawer (a header setting) and the cart page. The storefront's design named an `AddToCartButton`; the product form uses `useCart` instead, and storefront §6 now says so.
- **Existing stores**: migration `0019_cart_template.sql` puts the `main-cart` section into the base theme's `cart` template where a store's is still empty. A template with any section is left alone.
- **Deviations.** The cart has no checkout button, because `/checkout` does not exist before P4-WP7; "Buy it now" adds the product and shows the cart until then. A locked cart answers `409 cart_locked` until P4-WP7 can cancel its payment. Without JavaScript a product can be added, but the cart page only says that it needs JavaScript.
- **Pricing sits in `application/`**, not `domain/`: the dependency rule lets domain code import only `@sb/core`.
- Results:

  | Check | Result |
  | --- | --- |
  | Verify: `cart.spec.ts` (add, update and remove; a reload; eight additions at once from two tabs) | Passed on desktop and mobile, against the development servers and a production build |
  | Verify: concurrent changes at the API | `cart.int.test.ts`: passed |
  | Unit tests with coverage floors | API 1228 passed (branches 80.1%, floor 80%); storefront 287; theme SDK 218; base theme 67; contracts 226; db 90; i18n 1155. One flag test of the API timed out once beside other suites; the whole suite passed alone |
  | Integration tests | API: all 26 files, run in parts; db 53 passed. Three search tests and two performance budgets missed their time limits while other suites ran, and passed when run alone |
  | End-to-end | All ten specs passed on desktop and mobile. Three tests failed first in development mode on the busy machine and passed when run again |
  | JavaScript per template | 150,700 of 170,000 bytes gzip on every template (147,180 before) |
  | Lighthouse | **Not passed here.** Home page total blocking time: median 914 ms, limit 600; every other assertion passed. Compared with a build of `main` on the same machine, seven runs each in turn: `main` 342–1020 ms, median 521; this change 358–1456 ms, median 624. The ranges overlap, so a small cost is neither shown nor excluded; the pull request's run decides |
  | Visual baselines | Regenerated and compared with the old: the cart's count, the disabled look of quantity buttons, a few pixels of anti-aliasing, and the new cart template |
  | Contracts, migrations | `api:diff main`: no breaking change; `db:check` passed |
  | ESLint, `tsc` (the changed packages), Prettier, dependency-cruiser, knip | Passed |
  | Not run locally | `security:code`, `security:secrets`, the k6 load baseline, container images, and the whole-repository `pnpm lint`, `typecheck` and `test` |

### P4-WP3 — Customers and shopper accounts

**Covers:** CUS-001, CUS-002, CUS-003, IDN-013, SFR-009, CRT-004 · **Depends on:** P4-WP2 · **Spec:** [Security §5.2][sec] · [Storefront §10][theme] · [Data model §5][data]

- [x] P4.3.1 — Schema: `customers`, `customer_addresses`, `customer_auth_codes`, `customer_sessions`
- [x] P4.3.2 — Customer matching by store and email; guest and registered states; marketing consent with time and source; withdrawal
- [x] P4.3.3 — Shopper sign-in with a one-time email code; session cookie valid for one store
- [x] P4.3.4 — First-party account pages: orders, addresses, profile, sign-out
- [x] P4.3.5 — Cart merge on sign-in
- [x] P4.3.6 — Admin: customer list, detail, create and edit; Settings → Customer accounts
- [x] Verify — the same email in two stores yields two independent customers; a session is not valid on another store

Notes:

- **Schema** (P4.3.1): migrations `0021` and `0022`. `carts.customer_id` has its foreign key and an index now.
- **Customers** (P4.3.2): the `customers` module. One customer per store and email; a guest who signs in becomes registered and keeps what the store knew. Consent keeps when it changed and who changed it (`account` or `admin`), also for a withdrawal. Checkout's matching uses the same rules in P4-WP7.
- **Sign-in** (P4.3.3): security §5.2 has the rules. The worker makes the code, so that neither the database nor the queue ever holds it. The signing key of the codes is derived from `PREVIEW_TOKEN_KEYS`, so no new secret is needed. A code sent before a rotation still works while the old key is in the ring.
- **New setting**: `TRUST_PROXY_HOPS` for the storefront (default 0). A storefront behind a proxy needs it for the limits per IP; without it only the limits per email and per code apply.
- **Account pages** (P4.3.4): plain HTML from a route handler, no script, a policy of `default-src 'none'`. They work without JavaScript. The base theme (1.6.0) links to them from its header; stores on it get the link with the release.
- **Cart** (P4.3.5): `POST /storefront/v1/carts/claim`. The same variant keeps the larger quantity, not the sum.
- **Admin** (P4.3.6): Customers, and Settings → Customer accounts. Country names moved from the admin to `@sb/i18n`, which the account pages share.
- **Deviations.** The orders page is empty, and `GET /customers/me/orders` missing, until P4-WP8. Address forms are the same for every country until P4-WP4. The account pages show the store's name instead of its logo, because the logo is a setting of the header section. Turning accounts off takes up to 30 seconds to reach the storefront, which keeps a store's profile that long. The sign-in email has its own layout until the notification templates of P4-WP10.
- **Coverage.** The API's unit coverage leaves out the module's two PostgreSQL repositories, as it does those of the catalog, media, search and bulk modules; `customers.int.test.ts` runs them.
- Results:

  | Check | Result |
  | --- | --- |
  | Verify: `accounts.spec.ts` (one email in two stores is two customers; a session is none in the other store; the cart on two devices; staff and turning accounts off) | Passed on desktop and mobile, against the development servers and a production build |
  | Verify: the same at the API | `customers.int.test.ts`: passed |
  | Unit tests with coverage floors | API 1292 passed (branches 80.3%, floor 80%); admin 186; storefront 317; theme SDK 218; base theme 68; contracts 234; i18n 1362 |
  | Integration tests | API: every file passed, run in parts. The audit suite first failed for the six new audited routes without a scenario, which were added |
  | End-to-end | All eleven specs passed on desktop and mobile. The accounts, cart, keyboard and journeys specs first failed in development mode, on time limits, while the server compiled its routes; they passed when run again |
  | JavaScript per template | Within 170 KB gzip on every template; the admin starts with 219.2 of 300 kB |
  | Lighthouse | Passed |
  | Contracts, migrations | `api:diff` against P4-WP2: no breaking change; `db:check` passed |
  | Security | `security:audit`, `licenses`, `secrets` (commits only) and `code` passed; two false positives of the code scan are annotated |
  | ESLint, `tsc` (the changed packages), Prettier, dependency-cruiser, knip | Passed |
  | Not run locally | Visual baselines (the base theme's header differs only where a store offers accounts, which the playground does not), the k6 load baseline, `security:workflows`, container images, and the whole-repository `pnpm lint`, `typecheck` and `test` |

### P4-WP4 — Shipping and tax configuration

**Covers:** FUL-001, FUL-003, TAX-001, TAX-002, CHK-003 · **Depends on:** P4-WP1 · **Spec:** [Commerce flows §10–11][flows] · [Data model §7][data]

- [x] P4.4.1 — Address model and country dataset: formats, required fields, regions, postal-code patterns; shared validation
- [x] P4.4.2 — Schema: `shipping_zones`, `shipping_rates`; rate types flat, price-based and weight-based
- [x] P4.4.3 — Rate resolution for an address and a cart; carts without shippable lines skip shipping
- [x] P4.4.4 — Schema `tax_rates`; store tax settings; `TaxProvider` port with the rate-table adapter
- [x] P4.4.5 — Admin: Settings → Shipping & delivery; Settings → Taxes
- [x] Verify — a matrix of addresses and carts produces the expected rates and tax amounts

Notes:

- **Addresses** (P4.4.1): `@sb/core/addresses`, generated from libaddressinput (CC BY 4.0) by `pnpm gen:address-data`; commerce flows §11.1 has the rules. The API checks customers' addresses with it, and the admin's dialog and the account's form show the fields of the chosen country. Addresses saved before stay as they are until edited.
- **Shipping** (P4.4.2, P4.4.3): the `shipping` module, migration `0023`. `ShippingQuotes` tells "does not ship there" from "no rate for this cart". The Storefront API's `/carts/{id}/shipping-rates` comes with the checkout (P4-WP7), which is its first caller.
- **Taxes** (P4.4.4): the `tax` module. `StoreTaxes.forSale` waits for the checkout too. The cart has no destination, so it computes no tax; it says whether prices include it (base theme 1.7.0).
- **Admin** (P4.4.5): Settings → Shipping & delivery, and Settings → Taxes.
- **New stores ship nowhere and charge no tax** until the merchant adds a zone and rates; launch readiness should check the zone (P5). The demo stores have both.
- **Follow-up of P4-WP2, fixed after this package** (base theme 1.7.1). A shopper who pressed "Add to cart" before the page's script had run sent a form without the variant and reached an empty cart; one who picked a variant that early and pressed the button later got the variant the page had started with. The form now sends the product and the values picked, and `/cart/add` finds the variant; the script takes over what was picked (storefront §9).
- **Coverage.** The API's unit coverage leaves out the two modules' PostgreSQL repositories; `shipping-tax.int.test.ts` runs them.
- Results:

  | Check | Result |
  | --- | --- |
  | Verify: the matrix of addresses and carts (`shipping-tax.int.test.ts`) | Passed: rates and tax amounts, with prices without and with tax, shipping taxed, regions, and carts with nothing to ship |
  | Unit tests with coverage floors | API 1340 passed (branches 80.6%, floor 80%); admin 206; storefront 318; theme SDK 218; base theme 70; contracts 245; core 191; db 100; i18n 1533; generators 16. One flag test of the API timed out once beside other suites; the whole suite passed when run again |
  | Integration tests | API: every file, run in parts; db 54 passed. One media test failed once beside the code scan, on a file the worker had not deleted yet, and passed when run again |
  | End-to-end | All twelve specs passed on desktop and mobile against the development servers, the new `shipping-taxes.spec.ts` among them. A cart test and a keyboard test failed first, while the server compiled its routes, and passed when run again |
  | JavaScript per template | Within 170 KB gzip on every template; the admin starts with 223.1 of 300 kB |
  | Lighthouse | Failed once on total blocking time (604 and 775 ms, limit 600), then passed on the same build; the machine was busy |
  | Contracts, migrations | `api:diff`: no breaking change; `db:check` passed |
  | Security | `security:audit`, `licenses` and `secrets` (commits only) passed; `code` passed, with two false positives annotated |
  | ESLint, `tsc` (the changed packages), Prettier, dependency-cruiser, knip | Passed |
  | Not run locally | Visual baselines (the base theme's text changes only where prices include tax), the k6 load baseline, `security:workflows`, container images, and the whole-repository `pnpm lint`, `typecheck` and `test` |

### P4-WP5 — Discount codes

**Covers:** DSC-001, DSC-002, CHK-004 · **Depends on:** P4-WP2 · **Spec:** [Commerce flows §9][flows]

- [x] P4.5.1 — Schema: `discounts`, `discount_targets`, `discount_redemptions`
- [x] P4.5.2 — Types: percentage, fixed amount, free shipping; targets: order, products, collections
- [x] P4.5.3 — Conditions: minimums, dates, status, total and per-customer limits with atomic claiming and release
- [x] P4.5.4 — Apply and remove a code on the cart, with specific error codes
- [x] P4.5.5 — Admin: discount list and editor with usage counts
- [x] Verify — concurrent redemptions never exceed a usage limit

Notes:

- **The module** (P4.5.1, P4.5.2): `discounts`, migration `0024`. Commerce flows §9 has the rules, and data model §7 what differs from the plan: the columns `combines` and `eligibility` and the kind `buy_x_get_y` join in P6; targets have no foreign key; a redemption names its cart.
- **Claiming and releasing** (P4.5.3): `DiscountRedemptions`. Nothing calls it yet: the payment session (P4-WP6, P4-WP7) claims and releases, and P4-WP8 gives a redemption its order. Until then `usedCount` stays 0 and limits are only checked.
- **On the cart** (P4.5.4): one code; the Storefront API's two routes, the store's `/cart/discount`, `useCart().applyDiscountCode`, and base theme 1.8.0 with a field on the cart's page. CHK-004 asks for the same during checkout: its page comes with P4-WP7 and uses these routes.
- **Admin** (P4.5.5): Discounts, with dates in the store's time zone (`parseDateTimeInput` in `@sb/i18n`). A discount that was used is turned off, not deleted.
- **Verify**: `discounts.int.test.ts` makes 20 to 30 claims at once against PostgreSQL: a total limit, a per-customer limit and claims mixed with releases are never exceeded, and `used_count` always equals the redemptions. With the row lock and the conditional update taken out, the same tests fail (10 claims for a limit of 5).

### P4-WP6 — Payments core

**Covers:** PAY-001, PAY-002, PAY-003, PAY-005, PAY-006, PAY-007 · **Depends on:** P4-WP2 · **Needs decision:** D2 · **Spec:** [Commerce flows §5][flows] · [Security §8][sec]

- [x] P4.6.1 — `PaymentProvider` port with capability flags; a fake provider for tests
- [x] P4.6.2 — `payment_provider_configs` with envelope encryption through a `KeyManagement` port (local key adapter); test and live modes
- [x] P4.6.3 — Reference card adapter: Zarinpal, on the bank's page with its second factor, idempotent by the platform's own keys (was: hosted fields and wallets; decision D2, [ADR-021](../adr/0021-zarinpal-reference-gateway.md))
- [x] P4.6.4 — Manual methods: cash on delivery and bank transfer
- [x] P4.6.5 — `payment_sessions` and `transactions` with their state machines
- [x] P4.6.6 — Inbound notifications: raw storage, signature verification, deduplication, asynchronous processing serialized per payment
- [x] P4.6.7 — Admin: Settings → Payments (connect, enable, test-mode banner); credentials are write-only
- [x] P4.6.8 — Provider conformance suite
- [ ] Verify — the conformance suite passes against the provider sandbox and against the fake; a test proves credentials never appear in logs or responses

Notes:

- **Decision D2**: Zarinpal ([ADR-021](../adr/0021-zarinpal-reference-gateway.md)). It has no hosted fields and no wallets, so PAY-002 is reworded and CHK-009 waits for the first provider that offers wallets (P6-WP9).
- **The port** (P4.6.1) has no `update`: an edited cart cancels its payment and starts another. Zarinpal knows no idempotency keys; the unique key of a session and its lease do the work. If the platform stops between asking for a payment and recording it, a retry asks for another; no shopper was sent to the first, which expires unpaid.
- **Credentials** (P4.6.2): `SecretBox` over `KeyManagement`, whose local adapter takes its keys from the new setting `CREDENTIAL_KEYS`, required outside development and tests. A cloud key service (P0-WP8) would make sealing a network call, which must then leave the admin route's unit of work.
- **Manual methods** (P4.6.4) are configured and offered (`PaymentMethods.offered`); the orders they leave pending come with P4-WP7 and P4-WP8.
- **States** (P4.6.5): `authorized` can also be canceled, fail or expire, and work on one payment is serialized by a lease, not a transaction (commerce flows §5.2).
- **Notifications** (P4.6.6): the address names the store too, because row-level security needs it. Zarinpal sends none and is asked instead, by `payments.check` and a nightly round. Nothing completes a checkout yet: P4-WP7 connects both triggers.
- **Admin** (P4.6.7): a merchant ID is checked for its form only when it is saved; a wrong one shows at the first payment. The order of the methods cannot be changed yet.
- **Verify**: `pnpm test:providers` against Zarinpal's sandbox: 11 of 12 scenarios pass, and one is skipped. The sandbox lets any merchant read and capture any payment, so "another merchant's payment" cannot be tested there; it passes against the stand-in, which answers -53 as the documentation says the live service does. The sandbox answers 500 now and then, and the run asks again, as the platform does. The fake provider and the stand-in pass all 12 in `pnpm test`. The live service was not called: that needs a merchant's account.
- **Verify**: `payments.int.test.ts` stores and uses a credential, then finds it in no log line (at trace level), no answer and no table.

### P4-WP7 — Checkout

**Covers:** CHK-001, CHK-002, CHK-003, CHK-006, CHK-007, CHK-008, CHK-011, INV-004 · **Depends on:** P4-WP3, P4-WP4, P4-WP5, P4-WP6 · **Spec:** [Commerce flows §4, §6, §12][flows] · [UX §6.3][ux]

- [x] P4.7.1 — Checkout API: contact and addresses, shipping rates, rate selection, payment methods, payment session (locks the cart, reserves stock, claims the discount), completion
- [x] P4.7.2 — `CompleteCheckout`: provider verification, idempotency by cart, order creation, conversion of reservations, outbox events
- [x] P4.7.3 — Both triggers — client return and provider notification — call the same use case
- [x] P4.7.4 — Reservation reaper; editing the cart cancels an open payment session
- [x] P4.7.5 — Checkout pages: contact, localized address form, shipping method, payment, summary, discount code; inline validation; mobile first; theme branding; strict content-security policy
- [x] P4.7.6 — Order status page reachable by an unguessable token
- [x] P4.7.7 — Settings → Checkout: field requirements, order notes, marketing opt-in, terms acknowledgement
- [x] P4.7.8 — Failure paths: decline, abandoned authentication, expiry, lost stock, provider outage
- [x] Verify — journey J4 passes end to end in all its variants; a simultaneous client return and notification create exactly one order

Notes:

- **Brought forward from P4-WP8**: the order tables (P4.8.1) and, of P4.8.2, the snapshot from the totals breakdown and the numbering per store, because completing a checkout writes them. All that merchants do with orders, the screens, and the customers' order aggregates stay there.
- **Checkout API** (P4.7.1): the `checkout` module; the cart's contact, addresses and rate are the `cart` module's. Starting a payment stores the order it would become in the locked cart (migrations `0026`, `0027`; commerce flows §4.1).
- **Completion** (P4.7.2, P4.7.3): Zarinpal sends no notifications, so its second trigger is the check of P4-WP6. What the return address says is a hint only: it lets a refused payment be given up at once, since Zarinpal's inquiry does not tell a refusal.
- **Reaper** (P4.7.4): a job at the end of each payment, and an hourly sweep behind it.
- **Pages** (P4.7.5, P4.7.6): plain HTML from the storefront, which work without JavaScript. Base theme 1.9.0 links to them; "Buy it now" still shows the cart. The order page shows fulfillment and tracking once there are any (P4-WP9), and its address reaches the shopper by email with P4-WP10.
- **Circuit breaker** (P4.7.8): kept by each process on its own.
- **Tests**: `pnpm --filter @sb/api test-bank` stands in for Zarinpal's sandbox in the end-to-end tests, through `ZARINPAL_SANDBOX_URL`, which staging and production refuse.
- **Verify**: `e2e/tests/checkout.spec.ts` passes on desktop and mobile in all variants of J4, against the stand-in for the gateway: the sandbox itself was not paid at from the checkout. Three returns at once make one order there; `checkout.int.test.ts` sends three returns, two notifications and a settlement at the same moment and finds one order, and races shoppers for the last unit, on PostgreSQL. The provider in these tests that sends notifications is the fake one. The pages were also looked at right to left, on a phone.

### P4-WP8 — Orders

**Covers:** ORD-001, ORD-002, ORD-003, ORD-004, ORD-005, TAX-003 · **Depends on:** P4-WP7 · **Spec:** [Commerce flows §7][flows] · [Data model §6][data]

- [x] P4.8.1 — Schema: `orders`, `order_lines`, `order_tax_lines`, `order_discount_lines`, `order_shipping_lines`, `order_events` (built with P4-WP7)
- [x] P4.8.2 — Order snapshot from the totals breakdown; numbering per store with prefix and suffix (built with P4-WP7)
- [x] P4.8.3 — Status model with guarded transitions; a timeline event for every change
- [x] P4.8.4 — Admin API: list with filters and search, detail, cancel, archive, notes, tags, mark as paid
- [x] P4.8.5 — Admin: order list and order detail
- [x] P4.8.6 — Customer aggregates maintained from order events
- [x] Verify — order totals equal the engine's output for the completed cart; cancelling releases stock correctly

Notes:

- **Statuses** (P4.8.3): `orders/domain/status.ts` is the one place that allows a change; commerce flows §7 says how. The API answers each order with the `actions` it allows, and the admin offers those.
- **Deviation: cancelling does not refund** (ORD-003). Refunds are P4-WP9's; until then a paid order that is cancelled stays paid, and the dialog and the order page say that the money was not returned. P4-WP9 adds the choice to the dialog.
- **Restocking** (P4.8.4): with it the units can be sold again; without it they leave the stock. What an order still has committed is read from the inventory ledger, through a new index (migration `0028`), so fulfilling part of an order (P4-WP9) needs no change there.
- **A discount's use is not given back** by a cancellation: the specification does not ask for it.
- **Internal notes** are entries of the timeline, never changed or deleted. The shopper's note from the checkout is shown and stays theirs.
- **Search** covers the number, the email and the names on the order's own addresses, without an index of its own: it reads the store's orders. A trigram index is a follow-up if large stores need one.
- **Mark as paid** writes the whole total to `transactions` as a sale without a payment session. Partial payments are not supported.
- **Aggregates** (P4.8.6): the worker's subscriber `orders.customer_totals` counts the customer's orders again on every placed, paid and cancelled order. Test orders count for nothing; the total spent is what was received less refunds. P4-WP9 adds its refund event to the subscriber. Orders placed before this package are counted at the customer's next order event.
- **Shoppers** (left by P4-WP3): `GET /customers/me/orders` and the account's list of orders, each leading to its page. A cancelled order no longer says that it is being prepared.
- **Admin** (P4.8.5): the list shows open orders until another status is chosen. Bulk actions on orders are not in this package.
- **Verify**: `orders.int.test.ts` completes a cart with a discount, shipping and tax, and finds the order's totals equal to the cart's, which are the engine's. It cancels with and without restocking, repeats a cancellation and sends three at once, on PostgreSQL: the stock is released once. `e2e/tests/orders.spec.ts` finds, tags, notes, marks as paid and cancels orders in the admin on desktop and mobile, with axe, and reads the cancelled order as its shopper. The screens were also looked at right to left and on a phone.

### P4-WP9 — Fulfillment and refunds

**Covers:** FUL-002, PAY-004 · **Depends on:** P4-WP8 · **Spec:** [Commerce flows §8][flows]

- [x] P4.9.1 — Schema: `fulfillments`, `fulfillment_lines`, `refunds`, `refund_lines`
- [x] P4.9.2 — Fulfill in full or in part, with tracking; stock movements; status recalculation
- [x] P4.9.3 — Refund calculation and execution with the provider (idempotent); restock option; failure handling
- [x] P4.9.4 — Admin: fulfill dialog, tracking updates, refund dialog with an amount preview
- [x] P4.9.5 — Events `order.fulfilled`, `fulfillment.updated`, `order.refunded`
- [x] Verify — a property test proves refunds never exceed the captured amount; journeys J5 and J6 pass end to end

Notes:

- **Schema** (P4.9.1): migration `0029`. The runtime role may change a refund's outcome and a shipment's tracking, and nothing of their lines. `order_lines.removed_quantity` counts units refunded before they were sent.
- **Fulfilling** (P4.9.2): needs `orders:fulfill`. A shipment is `shipped` when it is recorded; nothing sets the other states of the data model yet. The stock of products that need no shipping stays committed after the sale, since nothing sends it.
- **Deviation: no pending transaction** (P4.9.3, commerce flows §8). `transactions` is append-only, so a refund that waits is `pending` on `refunds`, and the ledger gets a row for the outcome only.
- **The provider is asked by the worker**: the request records the refund and `refund.requested` in one transaction, and a job calls the provider, with no transaction open, until it answers. The admin watches the order meanwhile.
- **One refund at a time**: while one is pending, the order takes no other refund and no shipment.
- **Zarinpal** gives back the whole payment only, for 30 minutes (ADR-021). Otherwise staff pay the money back themselves and record it. The conformance suite now asks that a refund repeated with its key gives the same answer, in place of a refusal the second time.
- **Cancelling** (left by P4-WP8, ORD-003): the dialog leads to the refund of everything that is left. They are two requests, because refunding needs its own permission.
- **API**: an order carries its `fulfillments` and `refunds`, so their lists have no routes. `changesNothing` marks a `POST` that only calculates, in place of an audit action.
- **Reading an order** without a lock could mix two moments when a change committed between its queries; the new integration test found it, and the order is now read again when its version moved.
- **Shoppers** (CHK-007): their order page shows each shipment with its tracking, and what was given back. The emails that J5 and J6 end with are P4-WP10's.
- **Verify**: the property tests of `calculateRefund` (JPY, USD, KWD) and of the `orders` module refund at random and never pass what was captured. `after-sale.int.test.ts` does it over HTTP with the worker on PostgreSQL: four refunds at the same moment make one, a repeated request and a provider that was away move the money once, and a refusal changes nothing. `e2e/tests/after-sale.spec.ts` passes J5 and J6 on desktop and mobile with axe, up to the shopper's page instead of their email, and against the stand-in for the gateway: nothing was refunded at Zarinpal's own sandbox.

### P4-WP10 — Notifications

**Covers:** NTF-001 · **Depends on:** P4-WP8 · **Decision:** D8, any SMTP relay ([ADR-022](../adr/0022-email-over-any-smtp-relay.md)) · **Spec:** [Commerce flows §13][flows]

- [x] P4.10.1 — Notification service: event → template → render → `EmailProvider`; store branding, language and sender name
- [x] P4.10.2 — Templates: order confirmation, shipping confirmation and update, cancellation, refund, sign-in code, new order for staff
- [x] P4.10.3 — `email_messages` log; deduplication per event and recipient; retries
- [x] P4.10.4 — Production email adapter; bounce and complaint notifications
- [x] P4.10.5 — Admin: Settings → Notifications with preview and test send
- [x] Verify — each event sends exactly one email; rendering snapshots pass in both text directions

Notes:

- **Decision D8** (2026-12-23, product owner): any SMTP relay, no vendor. Refused addresses are known at once; later bounces and complaints are read from a mailbox over IMAP. New dependency: `imapflow` 2.15.1 (MIT).
- **The log** (P4.10.3): migration `0030`. One row per recipient, unique by event and recipient, and one job per row. **Deviation:** `email_messages` is not partitioned, because its unique key would then hold only within a month; old rows are deleted nightly.
- **Exactly once, with one exception** that SMTP leaves open: a worker that stops between the server's answer and its record sends the email again, with the same `Message-ID`.
- **Templates** (P4.10.2) are code with ICU texts on the runtime's layout, not React Email. `notification_templates` comes with editing (P6-WP6).
- **Staff** (part of NTF-004): each chooses whether they are told of new orders; owners are by default. More choices are P6-WP6's.
- **Sign-in code** (left by P4-WP3): the customers module makes the code, and this module writes, sends and logs its email, without the code in the log.
- **Order emails** now bring the address of the order's status page to the shopper (left by P4-WP7), and journeys J5 and J6 end with them (left by P4-WP9).
- **Not covered:** a payment reversed because the stock was gone (commerce flows §4) sends no email; NTF-001 does not list one. Nothing holds back emails to an address that bounced.
- **For a deployment:** `SMTP_URL` and `EMAIL_FROM` of a real relay; optional `BOUNCE_ADDRESS` with `BOUNCE_MAILBOX_URL`; `STOREFRONT_URL` when shops are not at `https://{domain}`.
- **Verify**: `notifications.int.test.ts` runs every order event over HTTP, the worker, PostgreSQL and Valkey: one email per recipient, also when the events are delivered again and when the mail server was away. It reads a bounce and a complaint from a Dovecot mailbox. `rendering.test.ts` keeps a snapshot of all seven emails in each text direction. `after-sale.spec.ts` counts the shopper's emails of J5 and J6, and `notifications.spec.ts` covers the admin screen with axe, both on desktop and mobile. No email went through a real relay: SMTP was tested against Mailpit and a stand-in.

### P4-WP11 — Policies and launch readiness

**Covers:** CNT-005 · **Depends on:** P4-WP7 · **Spec:** [Data model §8][data]

- [x] P4.11.1 — `policies` with starter templates; storefront policy pages; links in the footer and the checkout
- [x] P4.11.2 — Test-mode and live-mode indicators; test orders flagged
- [x] P4.11.3 — Launch-readiness endpoint: a payment method is enabled, shipping covers the store's country, policies are set, active products exist
- [x] Verify — checkout shows the policy links; readiness reflects configuration changes

Notes:

- **Policies** (P4.11.1) live in the `content` module, behind `content:read` and `content:write`; migration `0031`, event `policy.updated`. No policy is created with a store: a policy appears in the footer, at `/policies/{type}`, in the sitemap and under the checkout once it has text, and disappears when it is emptied.
- **Starter templates** are English texts of the shared catalog, filled with the business's details. Square brackets mark what is missing, and the editor warns while any are left. They are general examples, not legal advice, and no lawyer has read them.
- **Checkout**: the links open in a new tab, so that nothing typed is lost; the terms are also linked beside their checkbox. The order and account pages have the same links.
- **Base theme 1.10.0** shows the policies in its footer, except those its menu links to. All 44 visual baselines were recorded again, because the footer is on every page.
- **Test and live** (P4.11.2) follow from the payment methods that are on, through `GET /payments/mode`; the admin shows the mode on every page to everyone in the store. **Deviation:** `store_settings.is_test_mode` stays unused, because each method already has its own mode (P4-WP6). Test orders were already marked in the list, on the order's page and to the shopper (P4-WP7, P4-WP8).
- **Readiness** (P4.11.3): modules register their checks with tenancy's `LaunchChecks`. A payment method in test mode passes. "Shipping covers the store's country" also passes when a zone covers only some of its regions. The admin's setup guide and `POST /launch` are P5-WP9's.
- **Menus** can link to a policy by its address; the link picker does not list policies.
- **Tests**: the API's harness now drops events that an earlier test file left unpublished. The isolation suite leaves about 2,000, and a suite running straight after it waited too long for its own.
- **Verify**: `launch-readiness.int.test.ts` changes the configuration over HTTP, one step at a time and back, and readiness follows each change. `policies.int.test.ts` takes a policy from its template to the Storefront API, keeps it out of another store, and has two people save at once. `e2e/tests/policies.spec.ts` passes on desktop and mobile with axe: two policies written from their templates appear in the footer, at their address, in the sitemap and under the checkout. The whole integration suite passes (1,513 tests). Not run locally: the storefront's quality budgets and the rest of the browser suite, beyond the checkout, SEO and theme specs, which passed; both are checks of the pull request.

### P4-WP12 — Commerce hardening and the Alpha gate

**Depends on:** P4-WP1 to P4-WP11, P0-WP8 · **Spec:** [Testing §5.4, §8][test] · [Roadmap §4][roadmap]

- [x] P4.12.1 — Load tests: last-unit race, single-store flash sale, platform checkout throughput
- [x] P4.12.2 — Fault injection: duplicate, delayed and reordered notifications; provider timeouts; a crash at each completion step; Valkey outage
- [x] P4.12.3 — Reconciliation job for payments without orders and for stale pending transactions
- [x] P4.12.4 — Business metrics and alerts: checkout success, payment failures by provider, order-creation latency, orphan payments
- [x] P4.12.5 — Security review of checkout and payment paths against the threat model
- [ ] P4.12.6 — Dogfooding: an internal store on staging completes test-mode purchases; defects triaged
- [ ] Verify — every M1 gate criterion in the roadmap is met and recorded

**Notes (2026-12-23):**

- **Checks**: the API's integration suite (1,536 tests) and unit tests (1,773), the database's (54 and 118), lint, types, dependency rules, unused code, `pnpm alerts:check` and `security:workflows` pass. Not run locally: the browser tests, the storefront's quality budgets and the container images, which are checks of the pull request.
- **Verify is not met.** The state of every M1 criterion is in the [roadmap][roadmap]. P4.12.6 and the staging criteria wait for P0-WP8; D1 waits for a decision.
- **Load** (P4.12.1): the last-unit race is an integration test and `pnpm load:checkout` runs the rest. The development server sustains 100 checkouts a minute in one store beside 120 in another, not 500: NFR-SCAL-02 is not demonstrated ([load baseline](../operations/load-baseline.md)).
- **Faults** (P4.12.2): `payment-faults.int.test.ts` crashes completion after each of its eight steps, loses the provider's answers, repeats, delays and reorders notifications, and cuts or silences Valkey through a proxy. It found that Valkey commands had no time limit, so a silent server held requests without end; they now fail after 500 ms.
- **Reconciliation** (P4.12.3): from the provider's list of held payments (hourly, a new method of `PaymentProvider`) and from the platform's own rows (every five minutes, all stores), with two commands of `pnpm platform payments`. Zarinpal lists at most its last 100 unverified payments. A payment marked as returned by hand could still become an order; fixed, and its cart opens again.
- **Alerts** (P4.12.4) are Prometheus rules with tests and a runbook, checked by `pnpm alerts:check` in the pipeline. Nothing evaluates them until monitoring exists (P0-WP8).
- **Security review** (P4.12.5): [Security §8](../architecture/07-security-and-compliance.md). Three findings fixed, two open: holding stock without paying (medium, P0-WP8) and storing unsigned notifications (low, with the first adapter that receives any).

**Follow-ups:**

- P0-WP8: run `pnpm load:checkout` at 500 a minute on staging-sized machines. ~~Evaluate `infra/alerts/`; a limit per shopper at the storefront~~ Done in P0-WP8.
- The email to a shopper whose payment was given back (commerce flows §12) is not built.

---

## Phase 5 — Visual builder, content and domains

Goal: merchants design their store visually, publish content, and use their own domain.

### P5-WP1 — Editor foundation

**Covers:** THM-006 · **Depends on:** P3 · **Spec:** [Storefront §11–12][theme] · [UX §6.2][ux]

- [x] P5.1.1 — Full-screen editor route with the three-pane layout
- [x] P5.1.2 — Working copies: created on first edit; draft API with JSON Patch and versions
- [x] P5.1.3 — Preview sessions; preview frame in draft mode
- [x] P5.1.4 — Bridge protocol v1 in admin and storefront — handshake, select, selected, navigate, navigated, refresh — with origin checks
- [x] P5.1.5 — Document store: normalized working copy, selection, dirty state, patch history
- [x] P5.1.6 — Device widths and zoom
- [x] Verify — selecting in the tree outlines the element in the preview, and clicking in the preview selects it in the tree

Notes: Completed on 2026-12-24. **Verify:** `e2e/tests/editor.spec.ts`, desktop and mobile, against development servers: a section selected in the structure is outlined in the preview and brought into view; a click in the preview selects in the structure; both hold after a refresh and on another page.

- **Nothing is edited in the editor yet.** The inspector says so, and leads to Online store → Themes for the theme's settings. The document store already makes, undoes and tracks changes; its first users are P5-WP2 and P5-WP3.
- **JSON Patch** is our own (`packages/core/src/json-patch.ts`), as the editor needs the inverse of a patch and the API must refuse `copy`. A property test applies patches and their inverses to random documents.
- **`PREVIEW_TOKEN` moved** from the `storefront` module to `themes`, which makes the tokens; `storefront` reads them through its public interface.
- **The working copy** was built in P3-WP2; this package adds the patches.
- **Zustand 5.1.0**, not 5.1.1, which was two days old.
- **Not run locally:** the storefront's JavaScript budgets, which need a production build; the pipeline runs them.
- **Follow-up for P5-WP3:** every saved change writes an audit entry, so autosave will write many; decide then whether to group them. **For P5-WP4:** the document store ignores an answer older than what it holds, so discarding a working copy must start it anew.

### P5-WP2 — Structure editing

**Covers:** THM-005 · **Depends on:** P5-WP1 · **Spec:** [Storefront §12][theme] · [Tech stack §3.4][stack]

- [x] P5.2.1 — Drag-and-drop library chosen by a spike against NFR-A11Y-02 and recorded in the tech-stack document
- [x] P5.2.2 — Structure tree: header group, template sections, footer group, nested blocks
- [x] P5.2.3 — Operations: add from the catalog with presets, remove, duplicate, hide, rename, reorder — by pointer and by keyboard
- [x] P5.2.4 — Schema constraints applied in the interface and on the server
- [x] P5.2.5 — Template switcher with a preview-resource picker
- [x] Verify — end to end, a home page is built from an empty template using only the keyboard

Notes: Completed on 2026-12-24. **Verify:** `e2e/tests/editor-structure.spec.ts`, desktop and mobile, against development servers: with the keyboard alone the default home page is emptied, then built from sections that are added, moved, named, duplicated and hidden, and is the same after loading it again.

- **Library:** Pragmatic drag and drop, for the pointer only (tech stack §3.4). Moving by key or menu is a command of our own on the same change.
- **Names** are a new optional `name` of sections and blocks in the template document (storefront §5 rule 9). The format's version stays 1: older documents are valid as they are.
- **The catalog offers sections without presets too**, with their defaults. Otherwise the header and footer, which have none, could be removed and never added again.
- **Removing asks first**, as undo has no button before P5-WP4; reconsider there.
- **Changes are saved at once**, part of what P5.4.1 calls autosave, since a structural change is seen only once it is saved (storefront §12.3). The unsaved indicator, undo buttons and discard stay in P5-WP4. After a version conflict the editor offers the saved version; applying the changes again on top of it is P5.4.6.
- **Moves stay among siblings:** a block cannot be dragged to another section.
- **No preview yet** for the page, blog and article templates: the store has nothing to show with them before P5-WP6, so the switcher lists them as unavailable.

### P5-WP3 — Inspector and inputs

**Covers:** THM-006 · **Depends on:** P5-WP2 · **Spec:** [Storefront §4, §12.3][theme]

- [x] P5.3.1 — Inspector on the shared form generator: groups, help text, conditional visibility, reset to default
- [x] P5.3.2 — Inputs for every setting type, including rich text, color with contrast warning, font, media, link and resource pickers
- [x] P5.3.3 — Instant preview through `patch` and `set-theme-vars`; debounced save followed by `refresh` for everything else
- [x] P5.3.4 — Validation with inline errors
- [x] Verify — measured timings meet NFR-PERF-08

Notes: Completed on 2026-12-24. **Verify:** `e2e/quality/editor.quality.ts` against the built admin and storefront, on a machine with two processors, from the input event to the painted frame, 40 samples of each kind. Over four runs, at the 95th percentile, 50 to 68 ms for what the browser shows itself (budget 150 ms) and 498 to 568 ms for what the server renders (budget 800 ms). The pipeline measures it in the Storefront quality budgets job. `e2e/tests/editor-inspector.spec.ts`, desktop and mobile, changes settings of a section and of the theme and finds them again after a reload.

- **The first measurement failed** its 150 ms. The editor rendered its whole structure again for every letter; the structure and the inspector are now rendered only for what they show. The test records no trace, which takes a snapshot of both pages at every step and was measured with them.
- **Instant preview follows the theme's marks** (`editable`, storefront §12.3), so a section's `checkbox`, `select` and `range` wait for the server, as do fonts, whose files come with its rendering. As global settings, all that become CSS variables show at once, but for fonts. Storefront §4 says so now.
- **A refresh follows every save**, also of what was shown already, so that the preview always ends as the server renders it.
- **Contrast** is declared by the theme (`contrastWith`), as only it knows which colors are read on which. Base theme 1.11.0 declares its pairs. The warning is on Online store → Themes too, which has the same form.
- **`page` and `blog`** cannot be chosen before P5-WP6. The theme's settings are in the inspector already, since they are the same form; their panel, presets and custom code stay in P5-WP5.
- **Audit entries are not grouped** (the follow-up of P5-WP1). A run of typing is saved once it pauses, one entry each, and IDN-007 wants every change recorded; the audit log's screen (IDN-008, P7) can group them for reading.
- **Undo** has no button before P5-WP4; the history already takes a run of typing as one change.
- **Not run locally:** Lighthouse, which the pipeline runs, and the visual baselines, which it compares after the merge. No difference is expected: the marks are on draft pages only.

### P5-WP4 — Editing lifecycle

**Covers:** THM-007, THM-008, THM-009, THM-011 · **Depends on:** P5-WP3 · **Spec:** [Storefront §12.4–12.6][theme]

- [x] P5.4.1 — Undo and redo; autosave; unsaved indicator; discard
- [x] P5.4.2 — Publish in one transaction with a change summary; blocked while any template is invalid
- [x] P5.4.3 — Revisions: snapshot on publish, history, restore into the working copy
- [x] P5.4.4 — Theme library: add from the catalog, duplicate, rename, delete, publish another instance
- [x] P5.4.5 — Shareable preview links: create, expire, revoke
- [x] P5.4.6 — Presence indicator and version-conflict handling
- [x] Verify — journey J3 passes end to end; restoring a revision and publishing updates the storefront within five seconds

Notes: Completed on 2026-12-24. **Verify:** `e2e/tests/editor-lifecycle.spec.ts`, desktop and mobile, does journey J3: a section added from the catalog, its text and image edited, moved, looked at on a phone's width and published; then the first version restored and published. Against the built admin and storefront shoppers saw each publish after 0.5 to 2.1 seconds, over ten runs. The pipeline runs that journey on development servers, so the five seconds are checked by `e2e/quality/publish.quality.ts` on the built ones. NFR-PERF-08 still holds with the new top bar: 66 to 68 ms and 492 to 637 ms at the 95th percentile, over two runs.

- **Discard is for the published theme.** Its unpublished changes are a working copy, which discarding deletes. A draft has no other state to go back to but its history, so the action is off there.
- **The first publish keeps two revisions**: what was published, and the state the store began with, which nobody had published. Without it the first restore would have nothing to go back to.
- **Restoring does not ask.** What it replaces is kept as an `autosave` revision. Revisions on demand (`manual`) are not offered; THM-008 asks for those of a publish.
- **Merging after a conflict** happens by itself where the changes do not meet, and the editor says so. A list counts as one place, so two people who both reorder a page get the conflict, not a guess.
- **Undo by key** does not work while focus is inside the preview, whose keys the admin does not see, nor in a text field, which undoes its own typing. The buttons work always.
- **Removing a section still asks first** (the follow-up of P5-WP2): undo is there now, but only until the editor is closed.
- **Preview links** show the theme as it is when they are opened, and last at most 30 days. The page for a refused token now speaks of links that ended, not of an hour.
- **Presence** is asked for every 20 seconds and kept in Valkey only. Its route runs outside a unit of work, so that no transaction waits for Valkey.
- **`themes.int.test.ts`** starts each test with a fresh rate limit. On `main` it had failed once after P5-WP3, when a fast runner spent the burst of its one session.

### P5-WP5 — Global styles, presets and custom code

**Covers:** THM-004, THM-012, THM-013 · **Depends on:** P5-WP3 · **Spec:** [Storefront §15][theme]

- [x] P5.5.1 — Theme settings panel: color schemes, typography, layout, buttons, logo, favicon, social image
- [x] P5.5.2 — Style presets; section-preset library in the add-section catalog
- [x] P5.5.3 — Settings to CSS variables with instant preview
- [x] P5.5.4 — Custom CSS: size limit, sanitization, excluded from first-party pages
- [x] P5.5.5 — Custom HTML block in a sandboxed frame
- [x] Verify — inaccessible color pairs raise a warning; a test proves custom HTML cannot read cookies or the parent page

Notes: Completed on 2026-12-24. **Verify:** the form's contrast warning is in `settings-form.test.tsx` (since P5-WP3, now for every pair of the panel), and `describeTheme` refuses a style preset below AA in any color scheme. `e2e/tests/custom-code.spec.ts`, desktop and mobile, puts a script into the custom HTML of a real store's home page: cookies, the page around it, its address, both storages and the store's own cart endpoint all refuse it, and custom CSS is on theme pages and not in the checkout.

- **Color schemes** derive from the theme's five colors, as before; a merchant changes the colors, not each scheme.
- **Custom CSS is a setting** (`customCss`), not the column `theme_instances.custom_css`: undo, preview, publishing, revisions and the check of every write then work without a second path. The column is unused; a later release drops it.
- **What custom CSS may not hold is refused, not removed.** A merchant who pastes an `@import` is told so, instead of wondering why it does nothing.
- **A bug found on the way:** emails took the theme's logo for an address, while images are stored as `{ mediaId }`, so no email ever showed a logo. They do now, and use the theme's own logo when the header has none.
- **Logo, favicon and social image** are settings the platform reads by name in every theme (storefront §4).

### P5-WP6 — Content management

**Covers:** CNT-002, CNT-003, CNT-004, CNT-006, THM-010 · **Depends on:** P5-WP1 · **Spec:** [Data model §8][data] · [UX §8][ux]

- [x] P5.6.1 — Pages: schema, API, editor, storefront route
- [x] P5.6.2 — Blog: blogs and articles, admin screens, storefront templates and sections, article structured data, RSS
- [x] P5.6.3 — Alternate templates: create, and assign to products, collections and pages
- [x] P5.6.4 — Redirects: automatic on handle change; manual management with CSV import; cached runtime lookup
- [x] P5.6.5 — Contact-form section (emails the merchant) and newsletter sign-up (creates a customer with consent), both protected against spam
- [x] Verify — changing a product's handle permanently redirects the old address

Notes: Completed on 2026-12-24. **Verify:** `e2e/tests/content.spec.ts`, desktop and mobile: after a product's handle changes, its old address answers 308 to the new one with the query kept, and the browser ends on the product. `pages.int.test.ts` holds the rest: a chain of renames leads to the last address in one step, a handle given back is a page again, and collections, pages, blogs and articles do the same.

- **`published_at` alone** says whether a page or article is visible; the `status` column of the data model is gone. A later moment schedules it.
- **Redirects are looked up only where nothing is shown**, so a page always wins over a redirect, and pages that exist cost no lookup.
- **The newsletter has no double opt-in.** The consent is recorded with its time and source, as at the checkout. Where a market asks for a confirming email, it joins with campaigns (P6).
- **The contact form** keeps messages for 30 days and tells senders apart by a keyed hash. The first version hashed the address without a key, which could have been reversed by trying every IPv4 address; it never left this branch.
- **A bug found by the new tests:** the worker's cache job accepted only some kinds of tag, so a change of a blog or a redirect would not have reached the storefront's cache. It takes every kind now, and a test goes through all of them.
- **Alternate templates** are made in the editor's template switcher, which shows them with any resource of the kind.

### P5-WP7 — Custom domains

**Covers:** DOM-002, DOM-003, DOM-004 · **Depends on:** P3-WP9 · **Needs decision:** D4 · **Spec:** [Infrastructure §5][infra] · [Security §4][sec]

- [x] P5.7.1 — `DomainProvider` port: production adapter and local fake
- [x] P5.7.2 — Connect flow: ownership record, routing record, background verification, certificate status
- [x] P5.7.3 — Primary domain; permanent redirects from other hostnames; HSTS; canonical addresses
- [x] P5.7.4 — Safeguards: blocklist, one store per hostname, release on removal, periodic re-verification
- [x] P5.7.5 — Host-map invalidation on domain changes
- [x] P5.7.6 — Admin: Online store → Domains, with status and troubleshooting
- [ ] P5.7.7 — Submit `STORES_DOMAIN` to the Public Suffix List (moved from P3.9.6; start as soon as D4 names the domain, since inclusion takes time)
- [ ] Verify — on staging, a real test domain is connected, receives a certificate and serves the store (J8); a hostname verified by another store is refused

Notes: Built on 2026-12-24, except for P5.7.7 and the Verify, which need the server and the domains of P0-WP8 and decision D4. **Not run:** nothing was connected to a real domain, and no real certificate was asked for.

Checked instead: `domains.int.test.ts` against PostgreSQL and the worker (a second store is refused while a hostname is verified, by the code and by the database; the domain is released on removal and when the store closes); `edge-domains.test.ts` with the answers DNS can give; `e2e/tests/open-store.spec.ts` with the local stand-in, from the form to the redirect of the free address. The staging edge's configuration ran in a real Caddy 2.11.9 with its own authority: a proven domain got a certificate and HSTS, an unknown name got none, and HTTP led to HTTPS.

- **The production adapter is the platform's own edge** (ADR-023), since no hosted service may be used: nothing is registered anywhere. DNS is read, and the edge is asked over TLS at its own address, never at the merchant's.
- **That run found a mistake** in the first configuration: with a block for any hostname, Caddy no longer made certificates for `cdn.` and `media.`, which it took for covered by the stores' wildcard. Both ask for their own now (`tls force_automate`).
- **Unique among verified rows.** The old constraint gave a hostname to whoever asked first, so one store could have kept another from its own domain. Migrations 0035 to 0037.
- **Carts stay on the host they were made on** when the primary domain changes: cookies are host-only.
- **Nobody is emailed** when a domain is released; the admin shows it. A notification can join in P7.
- **Redirects named the server's own port** (found on 2026-12-27 with the first real custom domain, on a server outside P0-WP8's staging, where it also got a certificate from Let's Encrypt): behind the edge, another hostname of a store led to `https://<primary domain>:3000/…`, and so did the store's own redirects and the page that asks for its password. They start with `storeOrigin` now, as canonical addresses do; `proxy.test.ts` asks the proxy as the edge does. The Verify is still open: it asks for staging.

### P5-WP8 — Theme and section library

**Covers:** THM-001, THM-013 · **Depends on:** P5-WP5 · **Spec:** [Storefront §14][theme] · [Testing §5.7][test]

- [x] P5.8.1 — Further sections: testimonials, FAQ, video, gallery, logo list, countdown, featured product, blog posts, contact form, map, custom HTML
- [x] P5.8.2 — Two further first-party themes with their own presets
- [x] P5.8.3 — Theme quality matrix in CI for every theme: visual, accessibility, right-to-left, budgets
- [x] P5.8.4 — Theme catalog screen with live demos
- [x] Verify — all three themes pass the quality matrix

Notes: Completed on 2026-12-24. **Verify:** `pnpm test:quality` on the production build, for Base, Atelier and Bazaar: all 15 checks passed: every template and every section with each preset, in each look (11 in all), left to right and right to left, without a violation of WCAG 2.2 AA, no page wider than a phone's or a 320 px screen, and 153.8 KB of JavaScript (gzip) of the 170 KB allowed. Lighthouse and the other budgets passed too. The visual baselines are described below.

- **Atelier and Bazaar share the base theme's sections** through `@sb/theme-base/kit`, so a fix reaches all three. The rule that a theme imports only the SDK now lets a first-party theme that asks for it (`sharesBase`) import that kit; partner themes (P8) are not affected.
- **The matrix** runs in the Storefront quality budgets job on every pull request, and the visual baselines on `main`, as for the base theme. There are 24 new ones: the home, collection and product pages of Atelier and Bazaar, on a desktop and a phone, in both directions. Of the base theme's, only the eight that show every section changed, for the new sections. The clock stands still in them, for the countdown. It caught two accent colors of Bazaar whose field borders were too faint.
- **Its first runs found four more mistakes**, all fixed: the countdown's `role="timer"` stood on its list, which was then no list to a screen reader; headings with a word longer than the screen made the page scroll sideways (they break now); the frame of custom HTML was told the page's text color but not its background, and neither again when a look changed in the editor; and the playground showed the keys of presets' text instead of the text.
- **`Block` of the SDK keeps `data-*` attributes.** It used to drop them without a word, as JSX accepts them on any component: Bazaar's offers had neither their colors nor their width until its own tests looked.
- **Demos** answer in production too, with the sample store of the SDK, and only the admin may frame them.
- **Adding a theme** moved from a dialog to a screen of its own.

### P5-WP9 — Onboarding and launch

**Covers:** TEN-007, TEN-008 · **Depends on:** P5-WP4, P4-WP11 · **Spec:** [UX §7][ux]

- [x] P5.9.1 — Setup guide on the admin home, driven by launch readiness
- [x] P5.9.2 — Theme picker in onboarding; optional sample data with one-click removal
- [x] P5.9.3 — Storefront password and coming-soon page; Online store → Preferences
- [x] P5.9.4 — Launch action gated by readiness and a verified email
- [ ] P5.9.5 — Usability sessions with at least five first-time merchants; findings fixed or scheduled
- [ ] Verify — the median time to a published store is 30 minutes or less (NFR-USAB-01)

Notes: Built on 2026-12-24, except for P5.9.5 and the Verify: usability sessions need five merchants who have not seen the product, and the median time comes from them. **Not run.**

Checked instead: `launch.int.test.ts` (sample data in and out, the password, a launch refused for each missing check and for an unverified email) and `e2e/tests/open-store.spec.ts`, desktop and mobile, from a protected store to a launched one.

- **A new store is open from the start**, as TEN-002 and SFR-001 ask; the password is a choice. Launching records the moment and turns the password off.
- **The social image is not in Preferences.** It is a setting of the theme since P5-WP5, and Preferences links there, so that there is one place for it.
- **Sample products have no pictures.** They would have to be uploaded and inspected for each store first.
- **Samples are recorded** in `sample_records`, not marked with a tag, so removing them never takes a product of the merchant's.
- **The home page's next steps** (business details, staff) gave way to the setup guide of TEN-008.

### P5-WP10 — Boutique, a theme for women's clothing

**Covers:** THM-001 · **Depends on:** P5-WP8 · **Spec:** [Storefront §3, §14][theme]

Added on 2026-12-31 at the product owner's request.

- [x] P5.10.1 — Lists of products say what a card needs: the second picture, the options, the variants and whether they can be bought
- [x] P5.10.2 — The kit for other themes: a product card of their own in the shared sections, the product form's parts for the browser, blocks for loaders
- [x] P5.10.3 — `themes/boutique`: header, campaign, categories, tabs of pieces, looks to shop, editorial, promises, product page; six looks
- [x] P5.10.4 — Quick add, size guide with "find your size", colors as dots, wish list, large pictures, the bar to buy that stays
- [x] P5.10.5 — A clothing store in the SDK's samples, for the theme's playground and demo
- [x] Verify — the theme passes the quality matrix; its visual baselines are taken

Notes: Built and verified on 2026-12-31. The quality matrix passed in CI on the theme's pull request (#103), and the visual baselines were taken by the workflow and compared on `main` (#104). The test now waits for every picture before it takes a baseline: pictures further down a page load when they come near, and twelve baselines of Base and Atelier had lacked some too.

Checked before that, on a production build at a port of its own: the checks of `themes.quality.ts` for Boutique, every template and every section with each preset in all six looks, in English and in the pseudo-locale from right to left, at 1280, 390 and 320 px: no violation of WCAG 2.2 AA, no page wider than its screen, 164.0 KB of JavaScript (gzip) of the 170 KB allowed. `src/theme.test.tsx` runs the checks of every first-party theme; the theme's own parts have tests beside them.

- **Every store loads 6 KB more JavaScript** (gzip), whatever its theme: the build puts the client parts of all themes into the same files. 6 KB of the budget are left. The next theme with client parts of its own needs them split by theme first.
- **The loader of a section gets the section's blocks** (`blocks`), which the looks need: each of their blocks names a product. A loader that does not ask for them is unchanged.
- **Lists of products grew** by `secondImage`, `options` and `variants`, for every theme and the public Storefront API: additions only. A product with more than 100 variants has none in a list, and its card leads to its page.
- **The wish list is the browser's.** It needs no account, is on one device only, and tells the store nothing. A wish list that belongs to a customer is SFR-015 (P9).
- **The size chart is text in the theme's settings**, or a metafield `size_chart` of a product, so that no table editor was needed. The measurements a shopper types stay in the page.
- **The header stays on the screen in every theme** since the change after this package. The runtime wraps every section, and a sticky header inside its wrapper scrolls away with it, so the setting "Stay at the top while scrolling" had no effect in Base, Atelier and Bazaar. The shared header styles make the wrapper sticky instead, on screens at least 30em high; `e2e/tests/theme.spec.ts` checks it for every theme. The setting is on by default, so existing stores see it with the release.
- **The garments are drawn**, as the lamps of the other sample store are: there are no photographs in the repository.

### P5-WP11 — Editing on the page, and a look for every element

**Covers:** THM-018, THM-019, THM-020, THM-021, THM-022, THM-023, THM-013 · **Depends on:** P5-WP4, P5-WP5, P5-WP8 · **Spec:** [Storefront §5.1, §12][theme] · [ADR-031](../adr/0031-elements-have-a-look-of-their-own.md)

Added on 2026-12-31 at the product owner's request. No assistant and nothing generated is part of it (THM-017 is P9).

- [x] P5.11.1 — `style` and `locked` on sections and blocks: vocabulary, validation, CSS, screens, hover, parts, entrance animations
- [x] P5.11.2 — The canvas: toolbar, handles for width, height and position, dragging in the preview, writing texts in place
- [x] P5.11.3 — The inspector's Style and Advanced tabs, copying a look, the focal point of images
- [x] P5.11.4 — Several elements at once, copy, cut and paste across pages, locks, the editor's keys and their list
- [x] P5.11.5 — The section library with search and categories; saved sections; named versions
- [x] P5.11.6 — Themes: chosen products, figures, comparison, rows to swipe, shapes of pictures, sorting, wide menu panels, several announcements
- [x] Verify — the editor's browser tests pass on a desktop and a phone, the themes pass the quality matrix, and their visual baselines are taken

Notes: Built on 2026-12-31 and 2027-01-01. Checked in Chromium against the built admin and storefront, on a desktop and a phone: `editor-canvas.spec.ts` and the four older editor specs pass; every section and template of the four themes passes axe in all looks, from left to right and right to left, and fits screens of 320 px. The storefront loads 164.4 KB of JavaScript (gzip) of the 170 KB allowed, 0.4 KB more than before. Preview timings (NFR-PERF-08), 95th percentile: 53 ms of 150 for what the browser shows itself, 558 ms of 800 for what the server renders. The checks of the pull request (#107) passed. Against `main` the visual regression found every page of the four themes as it was; only the eight pictures with every section differed, by the new sections and presets, and were taken again from that run (2027-01-01).

- **The style layer is the platform's** ([ADR-031](../adr/0031-elements-have-a-look-of-their-own.md)): all four themes have it without a change, and documents without a style are byte for byte what they were.
- **Only the look differs by screen.** Settings of a section, such as the number of columns, are the same on all screens, as before. An element can be hidden on one screen and not on another.
- **Positions are offsets** from where the layout puts an element, not free coordinates, which would fall apart on other screens.
- **Images are framed, not cut:** a focal point, an aspect ratio and how the picture fills it. The file stays as it was uploaded. **Videos** are still given by address: the media library takes images only, and hosted video is MED-005 (P9).
- **Formatted text** is edited in its field, not on the page.
- **Saved sections are copies.** A change to one does not reach the others: shared sections would need a document of their own, and a decision about what publishing one page does to the rest.
- **The editor's texts load with the editor** (`apps/admin/admin-texts.ts`), since the admin's first script had reached its 300 KB: 297.2 KB now.
- **The Persian texts** of the editor have not been read by a native speaker, as those of P7-WP9.
### P5-WP12 — A new look for the admin

**Covers:** NFR-A11Y, NFR-I18N for the admin · **Depends on:** P5-WP11 · **Spec:** [UX §6.1, §9](../product/04-ux-and-information-architecture.md)

Added on 2027-01-01 at the product owner's request.

- [x] P5.12.1 — Tokens and components of `@sb/ui`: Inter and Vazirmatn served by the platform, a toned canvas with raised cards, soft status colors, `TableCard`, columns of figures aligned at the end
- [x] P5.12.2 — The shell: icons, sections that open one at a time, a header and navigation that stay in place, the search by Ctrl K that UX §6.1 asked for
- [x] P5.12.3 — Light, dark or as the device, in the user menu; the dark values existed and could not be reached
- [x] P5.12.4 — Home with the recent orders, the figures, the settings in groups, filters in one row, centered forms; the console in the same look
- [x] Verify — the admin's unit tests, lint, build and JavaScript budget pass; the journeys pass in Chromium on a desktop and a phone, axe included

Notes: Built on 2027-01-01. Nothing changed in the API. Verified by the checks of pull request #109. Checked on the development server with a store of 19 orders, in light and dark, in English and Persian, on a desktop and a phone: axe (WCAG 2.2 AA) found nothing on the pages tried, except that it objects to the page behind an open menu, which Radix hides from assistive technology. The admin's first script is 298.6 KB of 300 KB (gzip); the search loads when it is opened. The journeys were adapted to sections that open by a button.

- **Behavior that changed on purpose:** the pages of a section show only while it is open; the orders' tag and date filters are behind "More filters"; figures without an earlier period say "No earlier data".
- **The console** got the components and a calmer shell, not the search or the dark choice.
- **The Persian texts** have not been read by a native speaker, as those of P7-WP9.

### P5-WP13 — The admin, polished

**Covers:** NFR-A11Y, NFR-I18N, NFR-PERF-05 for the admin · **Depends on:** P5-WP12 · **Spec:** [UX §5, §6.1, §9, §10](../product/04-ux-and-information-architecture.md)

Added on 2027-01-01 at the product owner's request: what a review of the new look on a desktop and a phone found.

- [x] P5.13.1 — Lists as cards on a phone (`card` of `DataTable`, `stacked` of `Table`), product names in two lines, the variants' first column in sight while the others scroll
- [x] P5.13.2 — One `Page` with three widths that begin at the same edge; `scrollbar-gutter: stable`; the shell's outline before the script has arrived, and its skeleton while the session is read
- [x] P5.13.3 — Amounts with the unit after the number and without empty decimals, separators while an amount is typed, short amounts on a chart's axis
- [x] P5.13.4 — Settings as one entry in a fixed place; empty states with one action, for charts too; no export of nothing; one primary action per page, the others in "More"; `DangerZone`
- [x] P5.13.5 — Themes: the picture of the current theme, the library above the settings, settings in parts that open, larger style presets that show which is chosen
- [x] P5.13.6 — The product editor: tags as chips, the status first on a phone, image buttons of 44 px
- [x] P5.13.7 — The payment badge is green only with a gateway that is connected; no version 0.0.0; "Store short name"
- [x] P5.13.8 — Persian: days typed and picked in the Persian calendar, mirrored arrows, texts in their own direction
- [x] Verify — the admin's unit tests, lint, build and JavaScript budget pass; the journeys pass in Chromium on a desktop and a phone, axe included

Notes: Built on 2027-01-01. No route, contract or stored value changed. The journeys were adapted and were run by the checks of pull request #110, which all passed, in Chromium, Firefox and WebKit.

- **Behavior that changed on purpose:** the navigation does not list the pages of Settings; export, import and changing all products are in the menu "More"; a list's less important columns are left out of its cards; the theme library no longer repeats the published theme; `24.00 EUR` is written `24 EUR`, while `24.50 EUR` keeps its cents, and rials never show a fraction.
- **The payment badge** reads the store's payment methods, which takes `payments:manage`; a role without it sees the mode without a color.
- **Amounts outside the admin** are as before: the store's price filter, its addresses and the platform console use `amountInputOf()`; the admin's fields use `groupedAmountInputOf()`.
- **Toman** is not offered: amounts are kept and shown in the store's currency, which is the rial. Showing them in toman needs a setting of the store and a decision on what is typed.
- **The pictures of the themes** in `apps/admin/public/themes` are those of the site; `pnpm --filter @sb/e2e theme-pictures` writes both.
- **The first script** had no room left: the texts of the editor that no other page names now come with the editor (`admin-texts.ts`).

### P5-WP14 — One visual language for the platform's own screens

**Covers:** NFR-A11Y, NFR-I18N, NFR-PERF-05 for the admin, the console and the site · **Depends on:** P5-WP13 · **Spec:** [UX §9, §10](../product/04-ux-and-information-architecture.md)

Added on 2027-01-02 at the product owner's request: a modern, minimal and friendly look, by refinement only. Structure, features, texts and flows stay as they are.

- [x] P5.14.1 — Tokens: cool neutrals beside one blue accent, in light and dark, softer borders and shadows; the accent marks what is current or chosen everywhere
- [x] P5.14.2 — Components: one text size for buttons, `Radio` and `NativeSelect`, the utilities `surface-card`, `text-link` and `text-link-inline`; lists, menus, popovers and tables with the same radii and padding
- [x] P5.14.3 — The admin and the console: every card, link, radio, native select and filter uses them; equal gaps between cards
- [x] P5.14.4 — The platform's site: the same tokens, buttons, cards, fields and headings in its own stylesheet
- [ ] Verify — unit tests, lint, builds and the JavaScript budget pass; axe finds nothing on the pages in light, dark, English and Persian; the journeys pass in CI

Notes: Built on 2027-01-02. No route, contract, text or stored value changed.

- **The themes of stores** are not part of it: they are the merchants' looks, with baselines of their own.
- **The journeys** have not been run on this machine, whose ports are the live shop's: Verify stays open until the pull request's run.

---

## Phase 6 — Customers, marketing and analytics

Goal: merchants grow their business and see how it is doing. Gate: **M2 Private beta**.

### P6-WP1 — Customers and segments

**Covers:** CUS-004, CUS-005, MKT-003 · **Depends on:** P4 · **Spec:** [Data model §5][data]

- [x] P6.1.1 — Customer notes, tags and timeline; search by name, email and phone
- [x] P6.1.2 — Segments: filter model, saved segments, cached counts
- [x] P6.1.3 — Customer CSV import and export, preserving consent
- [x] P6.1.4 — Subscriber view, unsubscribe link and preference page, export
- [x] Verify — segment results match fixtures; unsubscribed customers are excluded from marketing sends

Notes: Conditions of a segment are evaluated by the database when they are asked for; only the count of a saved segment is cached, for an hour. Consent that a file imports never undoes a later withdrawal. The delivery half of the Verify is `apps/api/src/abandoned-checkouts.int.test.ts` of P6-WP3, the first marketing email there is: whoever follows its unsubscribe link gets no later one.

### P6-WP2 — Discounts, second iteration

**Covers:** DSC-003, DSC-004, DSC-005, DSC-006 · **Depends on:** P4-WP5 · **Spec:** [Commerce flows §2, §9][flows]

- [x] P6.2.1 — Automatic discounts with priority
- [x] P6.2.2 — "Buy X, get Y"
- [x] P6.2.3 — Combination rules; eligibility by segment or by customer
- [x] P6.2.4 — Usage report
- [x] Verify — golden vectors are extended; the totals engine remains deterministic and at its coverage floor

Notes: A cart still takes one code; combination is between that code and the automatic discounts, and among those. Discounts for segments or customers need the shopper to sign in, since an answer that depended on a typed email would tell whose it is. `CALCULATION_VERSION` stays 1: "buy X, get Y" is new input and changes no earlier result. In the API the offer is a field of its own beside a percentage, because a new variant of `value` would have been a breaking change (`pnpm api:diff`). The usage report is made by the `orders` module from the orders.

### P6-WP3 — Abandoned checkout recovery

**Covers:** CHK-010 · **Depends on:** P4-WP10 · **Spec:** [Commerce flows §3, §13][flows]

- [x] P6.3.1 — Detection job and `checkout.abandoned`
- [x] P6.3.2 — Recovery emails with configurable delay, optional discount, and a signed restore link
- [x] P6.3.3 — Admin: abandoned checkouts with recovery status and attribution
- [ ] P6.3.4 — Consent and legal classification of recovery emails confirmed for the launch market
- [x] Verify — the restore link reproduces the cart; recovered orders are attributed

Notes: P6.3.4 is open: whether a reminder is marketing under the law of the launch market (Iran first, decision D1) needs somebody who may give legal advice. Until then every store treats it as marketing, the stricter of the two: only shoppers who agreed get one, and no setting widens that. The delay is how long a checkout is left before it counts as abandoned; the email follows at once. An order counts as recovered when the checkout page was opened with the link's token, not when the link was followed, because mail scanners follow links.

### P6-WP4 — Analytics

**Covers:** ANL-001, ANL-002, ANL-003 · **Depends on:** P4 · **Spec:** [Data model §9][data] · [Security §10][sec]

- [x] P6.4.1 — First-party event collection: consent-aware, bot-filtered, pseudonymous
- [x] P6.4.2 — `AnalyticsStore` port on PostgreSQL: partitioned events, sessions, daily rollups in the store's time zone
- [x] P6.4.3 — Dashboard: sales, orders, average order value, sessions, funnel, top products and referrers, period comparison
- [x] P6.4.4 — Reports with CSV export
- [x] P6.4.5 — Reconciliation test against the order ledger
- [x] Verify — figures equal the order ledger for any range; dashboard queries stay under 500 ms p95 on a seeded year

Notes: Sales are not rolled up: every figure of money is read from the orders when it is asked for, so it cannot drift from the ledger, and a year of 20,000 orders stays within the time (`analytics.int.test.ts` prints the measurement). Only visits are counted into `daily_metrics`. An order counts on the day it was placed, less its refunds, whenever those were made; by product and collection the lines count after discounts, before refunds and without shipping, since a refund is of an order. Counting uses no cookie; `country_code` was left out of the events, as nothing looks up where an address is. Sessions of the last hour appear with the next count. Old partitions are dropped by the retention jobs (P7.6.3).

### P6-WP5 — Tracking, consent and channels

**Covers:** SFR-011, SFR-012, MKT-001, MKT-002 · **Depends on:** P6-WP4 · **Spec:** [Security §10][sec] · [Storefront §15][theme]

- [x] P6.5.1 — Consent manager: region-aware banner, categories, consent records
- [x] P6.5.2 — Pixels configured without code, with standard commerce events, gated by consent
- [x] P6.5.3 — Attribution: referrer and campaign parameters carried from session to order
- [x] P6.5.4 — Product feeds for shopping and social catalogs, regenerated on a schedule
- [x] P6.5.5 — Settings → Tracking & consent
- [x] Verify — in an opt-in region, no non-essential request fires before consent (automated test)

Notes: The region comes from the browser's time zone, not from an address lookup: the platform depends on no service for it, and pages stay the same for everyone. Whether the list of regions is right is a legal question to confirm with P6.3.4. The pixels were tested against their documented calls with the services' scripts blocked, not with real accounts. Feeds are for Google Merchant Center and Meta; local catalogs of the launch market such as Torob take their own API and are not covered. A campaign's link begins a new visit even within half an hour of the last one, so that the order after it is the campaign's. The consent question is painted with the page rather than after its scripts, which had put LCP over its budget. Lighthouse on this development server (2026-12-25, two runs of three): LCP (medians 0.9 to 2.1 s) and CLS (medians 0) pass; total blocking time does not: medians of 660 and 609 ms on the home page, 505 and 560 ms on the product page, 359 and 957 ms on the collection page, against 600. Nine runs each in turn on the product page gave 492 ms for Phase 5 and 586 ms for this phase, with ranges that overlap (200–786 and 306–718), so a small cost is not excluded; the pull request's run decides.

### P6-WP6 — Notification customization

**Covers:** NTF-002, NTF-004 · **Depends on:** P4-WP10 · **Spec:** [Security §6.1][sec]

- [x] P6.6.1 — Template editor per type and language: variables only, preview, test send, restore default
- [x] P6.6.2 — Email branding settings
- [x] P6.6.3 — Staff notification preferences
- [x] Verify — template-injection attempts cannot execute code or alter headers

Notes: What a merchant writes is the subject, the title and the text of an email; the items, totals and buttons around them stay the platform's, and are in English for a language the platform has no catalog for. The Verify is `templates.test.ts` (expressions, nested variables, markup, line breaks in a subject, a sign-in code in the log) and the same through the API and a sent email in `notifications.int.test.ts`.

### P6-WP7 — Order operations

**Covers:** ORD-006, ORD-007, ORD-008, FUL-004, PAY-009 · **Depends on:** P4-WP9 · **Spec:** [Commerce flows §5.4, §8][flows]

- [x] P6.7.1 — Invoices and packing slips: `PdfRenderer` port, localized templates, separate invoice numbering where required
- [x] P6.7.2 — Order export as a background job
- [x] P6.7.3 — Draft orders with custom items and a payment link
- [x] P6.7.4 — Local pickup and local delivery methods
- [x] P6.7.5 — Manual capture: authorize, then capture or void; expiry reminders
- [x] Verify — end to end: draft order → payment link → paid order

Notes: The PDF renderer is pdfkit inside the API rather than a rendering service, which nothing else needs; its fonts are OFL-1.1, for which `tools/ci/src/policy.ts` gains an exception for `@fontsource/*`. Its words are in English and Persian, and its fonts have Latin, Greek, Cyrillic, Arabic, Persian and Hebrew letters: characters outside them, such as Chinese or emoji, print as empty boxes, and there is no logo on the documents yet. The checkout asks for an address for a pickup too, since the address decides the taxes. Neither gateway of this phase can hold a payment, so manual capture is tested with the fake provider only and takes effect with an adapter that declares `holdHours`. A draft's link does not lead to the order once it is paid: the customer has the order's own page and email.

### P6-WP8 — Catalog enrichment

**Covers:** CAT-010, CAT-011, CAT-012, INV-005 · **Depends on:** P2, P5 · **Spec:** [Data model §9][data]

- [x] P6.8.1 — Metafields: definitions, typed values, Storefront API exposure, use as dynamic sources in theme settings; Settings → Custom data
- [x] P6.8.2 — Reviews: post-purchase request, verified submission, moderation, storefront section, rating structured data
- [x] P6.8.3 — Low-stock thresholds and a digest notification
- [x] P6.8.4 — Scheduled publishing
- [x] Verify — metafield type-validation tests pass; review spam controls are tested

Notes:

- **Custom data in themes.** A setting of a product or collection template can show a field instead of a value of its own (`{ "metafield": "<key>" }`, storefront §5 rule 12). Other pages have no resource with custom data, so the API refuses it there. Variants' custom data is in the Storefront API, but no theme section shows it yet.
- **Custom data is not in the product and customer CSV files.** It is changed in the admin and through the API.
- **Reviews** need the address of an order, so a store without orders has none; there is no import of reviews from elsewhere, and no pictures in them. What looks like spam is judged by rules, not by a service.
- **Themes.** The reviews section is in the default product template (themes 1.13.0 and 1.1.0). Stores that already have a theme add it in the editor; stars beside titles and on cards appear by themselves.
- **Low stock** is counted over all of a variant's locations, and told once a day at eight in the store's time.
- **Scheduled publishing** happens at most ten minutes after the time that was set.

### P6-WP9 — Second payment provider and adapter kit

**Covers:** PAY-008, CHK-009 · **Depends on:** P4-WP6 · **Needs decision:** D1, D2 · **Spec:** [Commerce flows §5][flows]

- [x] P6.9.1 — Provider chosen for the launch market and recorded as an ADR
- [x] P6.9.2 — Redirect-based payment flow supported in checkout
- [x] P6.9.3 — Adapter implemented behind the port
- [x] P6.9.4 — Adapter guide and conformance kit documented for further providers
- [x] Verify — both providers pass the conformance suite and are offered at checkout

Notes:

- **The provider** is Zibal, and the launch market is Iran first (decisions D1 and D2, 2026-12-25; ADR-024). The redirect flow was already the checkout's, since Zarinpal has it too (P4-WP7). New is that the page on the way out names the store's origin, which Zibal requires.
- **CHK-009 (wallets)** still has no provider: neither gateway offers one. The port's `wallets` capability is there for the first that does.
- **Refunds of Zibal payments are recorded by hand.** Its refund service needs a contract and a token that no test account has, so it was not built untested.
- **Seen on 2026-12-25:** both adapters pass the suite against the providers' real test systems. Skipped as impossible there: other merchants' payments and the list of held payments in Zarinpal's sandbox, and secrecy of the merchant ID in Zibal's, which is public. A live payment was not made: it needs a merchant's account.

### P6-WP10 — Migration tooling

**Covers:** DAT-001 · **Depends on:** P2-WP7, P6-WP1 · **Spec:** [API design §6.2][api] · [UX §5][ux]

- [x] P6.10.1 — Mapping layers for the product and customer exports of two common platforms
- [x] P6.10.2 — Import wizard with column mapping, dry-run report and a post-import checklist (redirects for old addresses)
- [x] Verify — sample exports import with at least 95% field coverage; the gaps are documented

Notes: The platforms are Shopify and WooCommerce, whose column names are read in English and Persian. Coverage is counted over the cells that say something; the definition, the figures and the gaps are in the [bulk module's README](../../apps/api/src/modules/bulk/README.md#files-of-other-platforms). The exports held to 95% are the repository's own, made after the platforms' documentation and exporters; of the platforms' samples, a Shopify store's export reads at 100%, WooCommerce's at 96.4% and Shopify's customer template at 94.7%. Shopify's newer product template, which fills in every column there is, reads at 75.5%: Google Shopping's feed and parcel measures have no place here. No export of a merchant's real shop was at hand. Stock comes with a product only when the import creates it. A product's old address in WooCommerce is not in its export and is taken from its name, under `/product/`.

---

## Phase 7 — Billing, platform operations and launch

Goal: the platform charges for itself, is operated safely, and opens to the public. Gate: **M3 General availability**.

### P7-WP1 — Plans and entitlements

**Covers:** BIL-001, BIL-006, MED-004 · **Depends on:** P1-WP7 · **Needs decision:** D5 · **Spec:** [Product vision §9][vision]

- [x] P7.1.1 — Versioned plan catalog managed without a release
- [x] P7.1.2 — Enforcement audit: every limit and feature gate wired and tested
- [x] P7.1.3 — Usage metering and meters in the admin for storage, staff and products
- [x] P7.1.4 — Warnings at 80% and 100%; upgrade prompts at the point of need
- [x] Verify — in an upgrade and downgrade matrix, over-limit resources are never deleted

Notes:

- **The catalog** is `platform.plans`, versioned. `PlanCatalog` publishes a change as a new version, retires the ones before it and tells every process; stores keep the version they have. The database refuses the runtime role any change to a version's price or entitlements. Staff use `pnpm platform plans` until the console (P7-WP4).
- **Decisions D5 and D6 (2026-12-26):** version 2 of the four plans is in rials, at placeholder prices. Every store was still trialing, so migration `0050` moved the trials to the new version.
- **Enforcement audit.** Wired before: `stores.max`, `products.max`, `themes.max_instances`, `domains.custom`, `checkout.abandoned_recovery`, `analytics.reports`. Wired here:
  - `staff.max`: an open invitation holds a place; accepting one is refused, before an account is made, if the plan has shrunk since.
  - `storage.max_bytes`: uploads under way count from the moment they are announced; an import says that an image does not fit.
  - `discounts.automatic`: automatic and "buy X, get Y" discounts cannot be created or turned on; those that are on stay, and can be edited and turned off.
  - `branding.remove_badge`: the storefront, not the theme, shows "Powered by StoreBuilder" under the footer of every other store. It is text; the link comes with the marketing site (P7-WP9).
  - Nothing to enforce yet: `api.access` (P8 builds what it gates). `support.level` and `transaction_fee_bps` are information.
- **Meters** cover the five limits, not only storage, staff and products. Each module registers its counter with `UsageMeters`, as with `LaunchChecks`, and counts as its limit does. Limits are checked before the write without a lock, so requests at the same instant can pass one by the few that were under way.
- **Tests and the demo.** The staff limit is five on the trial's plan. Suites that need more members give their store an override (`test/staff-limit.ts`), and the demo stores, with a member of every role, are seeded on `pro`.
- **Warnings** show from 80% where something is added (products, media, themes, staff), and the meters are in Settings → Plan, which P7-WP2 extends with billing.

### P7-WP2 — Subscription billing

**Covers:** BIL-002, BIL-003, BIL-004 · **Depends on:** P7-WP1 · **Needs decision:** D6 · **Spec:** [Architecture §13][arch]

- [x] P7.2.1 — `BillingProvider` port and reference adapter; plan catalog synchronized to the provider
- [x] P7.2.2 — Trial to paid: plan choice and hosted capture of the payment method
- [x] P7.2.3 — Upgrade, downgrade with proration, interval change, cancel at period end, reactivate
- [x] P7.2.4 — Invoices, receipts, billing details and tax ID; tax on subscription invoices
- [x] P7.2.5 — Subscription state from provider notifications (idempotent), with reconciliation
- [x] P7.2.6 — Settings → Plan & billing
- [x] Verify — journey J9 passes end to end in the provider's test environment

Notes:

- **Decision D6 (2026-12-26, ADR-025):** the platform keeps subscriptions and invoices itself. A renewal is an invoice, made seven days before the period ends and paid by hand on the bank's page through the platform's own Zarinpal merchant ID. No card is stored and nothing is charged by itself.
- **What the decision changes in the tasks.** P7.2.1: there is no catalog at the provider to synchronize. P7.2.2: the merchant pays the first invoice instead of leaving a payment method. P7.2.5: Zarinpal sends no notifications, so the API asks it when the merchant returns and the worker asks about every payment still open.
- **Without `BILLING_ZARINPAL_MERCHANT_ID`** the admin shows plans and invoices and says that payments are not possible; nothing changes for the store.
- **Paid once.** Two requests that settle the same payment are serialized by the subscription's lock, and a payment that is `paid` never changes. A payment for an invoice withdrawn meanwhile is not taken, so the gateway returns it; if it was taken already, it becomes credit.
- **Tax** is one rate, a setting, for merchants in the platform's own country. **Billing details** belong to the organization; an invoice keeps both sides as they were when it was made. Invoices and receipts are PDFs in English or Persian.
- **The Verify** ran `e2e/tests/billing.spec.ts` on desktop and mobile against the stand-in for Zarinpal's sandbox (`pnpm --filter @sb/api test-bank`), not Zarinpal's own sandbox.
- **What follows an unpaid period** is P7-WP3: here a subscription only becomes `past_due`, and the store goes on working.

### P7-WP3 — Dunning and store lifecycle

**Covers:** BIL-005, TEN-006, TEN-009 · **Depends on:** P7-WP2 · **Spec:** [Security §9][sec]

- [x] P7.3.1 — Failed payments: retries, emails, banners, a grace period, then `past_due` and `suspended`
- [x] P7.3.2 — Suspended behavior: storefront unavailable page; admin limited to billing and export
- [x] P7.3.3 — Trial-expiry flow
- [x] P7.3.4 — Store closure: export offer, retention window, scheduled deletion, domain release
- [x] Verify — lifecycle tests cover every state and reactivation from each

**Notes:**

- **There is nothing to retry:** decision D6 has no stored cards, so P7.3.1's retries are reminders with the open invoice: three days before a trial ends; a week and a day before a paid period ends; when it is overdue; two days before the store stops; and when it stopped. Each is sent once. A trial has the same grace period of seven days.
- **Nobody loses a store for want of a way to pay:** while `BILLING_ZARINPAL_MERCHANT_ID` is not set, no subscription ends and nobody is reminded. Migration `0053` gives trials that are over or nearly over 14 new days. Stores that were suspended before it count as suspended by staff.
- **A store follows its subscription** through `subscription.changed`, moments after a payment and not in its transaction.
- **Limited to billing and export** (P7.3.2) means that everything can still be read: `worksWhile` on a route contract names the changes that still work, and a test lists them.
- **What is kept after the deletion** is orders with their lines, payments, refunds, shipments and invoices, for ten years. That period, and which records it covers, needs legal advice with P7.6.1. The store's audit log expires after its 24 months as before.
- **Domains** were already released on closing (P5-WP7).
- **The unit tests of `packages/db`** had not been run with P7-WP2; two lists of constraints in them were out of date and are corrected here.

### P7-WP4 — Platform console

**Covers:** PLT-001, PLT-002, PLT-003, PLT-004, PLT-006, PLT-007 · **Depends on:** P1-WP9 · **Spec:** [Security §13–14][sec]

- [x] P7.4.1 — `apps/platform-admin` on a separate origin: single sign-on, mandatory MFA, staff roles
- [x] P7.4.2 — Search and detail views for organizations, stores and users
- [x] P7.4.3 — Actions with recorded reasons: suspend, reinstate, close, extend trial, override entitlements, credits
- [x] P7.4.4 — Impersonation: reason, time limit, read-only by default, banner, excluded areas, a record visible to the merchant
- [x] P7.4.5 — Abuse-report queue and takedown workflow
- [x] P7.4.6 — Theme catalog management; feature-flag management
- [x] P7.4.7 — Business metrics dashboard
- [x] Verify — journey J10 passes end to end; every console action appears in the audit log

**Notes:**

- **On an origin of its own:** `CONSOLE_URL`, `http://localhost:5174` in development and `https://console.<PLATFORM_DOMAIN>` on staging. Its image is `platform-admin`, built, scanned and deployed like the admin's. **The ruleset on GitHub must be imported again:** the required checks now include `Container image (platform-admin)`.
- **Single sign-on** is the provider of P7-WP5 (`OIDC_*`), which has to be linked to the account already and then still needs the authenticator app. None is configured anywhere yet, so staff sign in with their password and code.
- **The console runs with the rights the API has.** Data model §1.1 had planned the system role for it; no route needed it. Granting and revoking staff therefore stays a command, and the figures are the worker's.
- **Who reads is on record too:** every route of the console names its audit action, so opening a list is an entry. Nothing is loaded before it is asked for, or the log would tell of pages nobody opened.
- **An elevated visit** (one that may change things) is for admins only. The merchant reads of a visit, its reason and its end in Settings → Audit log, without the staff member's name.
- **The abuse queue** is filled by staff. The public way to report, and the signals, are P7-WP8, which writes to the same table.
- **Retired themes** can no longer be added, and stores that have them keep them; a withdrawn version is not installed any more.
- **English only:** the console's texts are its own and not part of the language packs.
- **The figures** are by UTC day, in each currency by itself, counted by the worker each hour for that day and the one before. Days before the first count, and days on which no worker ran, stay empty.
- **From P7-WP5:** the audit log's export did not escape cells that a spreadsheet reads as formulas, and a browser's name is whatever its sender wrote; corrected here with a test.
- **From P7-WP1 to P7-WP5:** the database adapters of this phase were missing from the list of files that only integration tests cover, so the unit tests' coverage was under its floor of 80%, which had not been noticed. They are listed now, as those of earlier phases are, and the logic has unit tests.
- **The line chart** moved from the admin to `@sb/ui`, which both use.
- **Verify, run on 2026-12-26:** API unit 2,713 tests with coverage over its floor; integration, 2,732 of 2,733 of the API and 58 of `packages/db`, the one failure being a plan that the console's test left behind, corrected and run again with its neighbours (234); admin 565; console 33; `packages/ui` 64. `console.int.test.ts` calls every route of the console and finds its audit entry. Journey J10 is `e2e/tests/console.spec.ts`, which passed on both viewports with axe, with `account-security.spec.ts` and `admin.spec.ts`; the other browser specs and `pnpm test:quality` were not run. The console's image was not built on this machine: its Caddyfile was run with the built files in the same Caddy image, and the staging edge's configuration validated, but the rehearsal of the staging server was not run.

### P7-WP5 — Account security

**Covers:** IDN-008, IDN-009, IDN-010 · **Depends on:** P1-WP1 · **Spec:** [Security §5][sec]

- [x] P7.5.1 — Authenticator-app MFA with recovery codes; step-up authentication for sensitive actions
- [x] P7.5.2 — Organization-wide MFA requirement
- [x] P7.5.3 — Sign-in with an external identity provider
- [x] P7.5.4 — Settings → Security: sessions, sign-in history, new-device alerts
- [x] P7.5.5 — Settings → Audit log, with filters and export
- [x] Verify — MFA bypass attempts fail; the recovery flow is tested

**Notes:**

- **Account security is a page of its own**, opened from the user menu, and not Settings → Security: it belongs to a person, who may work in several stores or in none that is open to them (UX §4). What belongs to the organization, requiring a second factor of everyone, is on Settings → Staff & permissions.
- **Step-up** is `stepUp` on a route contract. The admin asks for the password or the code once and sends the refused request again (`step-up.ts`), so no screen knows which of its actions these are.
- **An organization's requirement** closes its stores to whoever has no second factor; it does not sign them out, so that they can set one up.
- **A password reset keeps the second factor.** Whoever lost the app and the recovery codes is helped by `pnpm platform accounts reset-mfa`, after somebody has checked who they are.
- **One external provider** for the whole platform, any that speaks OpenID Connect, set with `OIDC_*`; none is set anywhere yet. It was tested against a stand-in that signs its own tokens, not against a real provider. Organizations with providers of their own, and SAML, are not planned before P8.
- **The bot challenge and the breached-password check** are still the offline ones of P1-WP1.
- **The first browser** an account is used from after this release is remembered without an email, or everybody would get one.
- **The audit log** shows the store's own entries and the platform's about the store or its organization. That the platform's staff did something is shown; who of them, from where and their notes are not. Sign-ins are in the account's own history and not in a store's log.
- **From P7-WP3:** the integration test of the demo seed had not been run with it, and expected trials where the demo stores are now paid for; corrected here with the runbook. Its test helper also broke `pnpm build` of the API; moved to `src/test-support`.
- **Verify, run on 2026-12-26:** API unit 2,664 and integration 2,648 tests, `packages/db` 214 and 58, admin 568, all passed; the bypass attempts, the simultaneous use of one code and the recovery are in `identity.int.test.ts`. `e2e/tests/account-security.spec.ts` passed on both viewports with axe, and `journeys.spec.ts` on desktop (with a longer time limit on this machine). The other browser specs, `pnpm test:quality` and the storefront were not run.

### P7-WP6 — Privacy and compliance

**Covers:** CUS-006, DAT-002, DAT-003 · **Depends on:** P6 · **Spec:** [Security §8–10, §17][sec]

- [x] P7.6.1 — Customer data export and erasure, propagated to search and analytics, audited
- [x] P7.6.2 — Full store export as a downloadable archive
- [x] P7.6.3 — Retention jobs for every category in the retention table
- [ ] P7.6.4 — Legal documents with versioned acceptance tracking; sub-processor list
- [ ] P7.6.5 — PCI evidence pack; data map; legal review of the platform's PCI role
- [ ] P7.6.6 — Manual accessibility audit of admin, checkout and themes; remediation; accessibility statement
- [x] Verify — after erasure, no personal data of the customer remains in the database, the search index or analytics

**Notes:**

- **What a store holds of a person** is registered by each module with `PersonalData` of the customers module, ten sections in all, and one transaction empties or deletes them. Orders placed with the same email without an account are included. The erasure is refused while an order is open or a payment under way, asks for a proof of who asks (`stepUp`) and is audited.
- **Found by the test that searches every table after an erasure:** answers kept for retries still named the customer (emptied now), and the worker could write an address into the email log while an erasure ran (both hold a lock of the store now, `personal-data-lock.ts`; the interleaving is forced in a test).
- **Left as they are:** tags that a merchant put on an order, what a payment provider sent (90 days; no adapter in production receives any), import and export files (7 days) and backups (35 days).
- **Search and analytics:** the search index holds products alone. Visits are kept under a pseudonym that means nothing after two days; the erasure cuts the visit from the order it led to.
- **`docs/compliance/data-map.md` is tested:** every column tagged `pii` is in it, and nothing else. 31 columns got the tag that they lacked.
- **The archive of a store** is a kind of bulk job, so it has the cap, the progress, the links and the 7 days of every export. It is no snapshot: each page is read in a transaction of its own. The tables of all modules are read in one place, `system/store-archive.ts`, where a test has every tenant table decided and no secret in it.
- **Retention** (`scheduled.retention`): the months of the audit logs, the outbox and the visits, which were made but never dropped, and sessions of staff, invitations, handled events and preview links. The table of security §9 said 90 days for messages of the contact form; 30 days is what the contract and P5-WP6 have, and the document was wrong.
- **P7.6.4 is built, and open for its texts:** six documents in English, drafts that say so on every page (`legalTextsAreDrafts`). Everybody accepts the terms and the privacy policy, an owner the data-processing agreement, before the admin opens; records can only be added. Open: counsel, the name and address of the operator, the names of the hosting provider and the email relay.
- **P7.6.5 is written, and open for its review:** [PCI evidence](../compliance/pci-evidence.md) with three questions for counsel, [data map](../compliance/data-map.md). Open too: scans by an approved vendor, which need a public staging.
- **P7.6.6 is not done:** the audit needs people with assistive technology. The list of what they have to do and a draft of the statement are in [the accessibility statement](../compliance/accessibility-statement.md).
- **Verify, run on 2026-12-27:** API unit 2,741 tests with coverage over its floor and integration 2,771 in 55 files, `packages/db` 214 and 58, contracts 350, i18n 4,495, all passed; admin 578 of 581, the three corrected and run again with their files (38). The erasure's search through every table, the index and the visits is `personal-data.int.test.ts`. API and admin builds passed; the admin's initial JavaScript is 287.2 of 300 kB. The browser specs, `pnpm test:quality`, the storefront's tests and the console's were not run.

### P7-WP7 — Reliability and performance hardening

**Depends on:** P6 · **Spec:** [Infrastructure §9–12][infra] · [Testing §8][test]

- [ ] P7.7.1 — Load and soak tests at design capacity (NFR-SCAL-01, NFR-SCAL-02); capacity report
- [x] P7.7.2 — Noisy-neighbor tests; per-store limits tuned
- [x] P7.7.3 — Autoscaling; connection pooling; index review; slow-query monitoring; read replica for reports
- [ ] P7.7.4 — Restore and disaster-recovery drills meeting the recovery objectives
- [ ] P7.7.5 — Fault-injection day covering every dependency
- [ ] P7.7.6 — SLO dashboards, burn-rate alerts, round-the-clock on-call, incident process, public status page
- [ ] P7.7.7 — All runbooks written and exercised
- [ ] Verify — SLOs are met for 30 consecutive days during the beta

**Notes:**

- **What is open needs servers and people.** P7.7.1: the runs exist (`pnpm load:checkout`, `load:noisy`, `load:soak`, `load:storefront`), but the only machine measured is small and shared, so the design capacity is **not demonstrated**; the [capacity report](../operations/load-baseline.md#capacity-report) says what was. P7.7.4: restores are rehearsed on one machine (`infra/staging/rehearse.sh`), not on staging. P7.7.5: the tests cover the database, Valkey, search, payment providers and the mail server; storage and the worker, and the day itself, are drills on staging. P7.7.6: the dashboard, the burn-rate alerts and the incident process exist; who is on call and where the status page lives are for the owner. P7.7.7: every runbook is written; they are not exercised. All of it is in [go-live](../operations/go-live.md#2-drills-before-the-opening).
- **A busy store took the others with it** (P7.7.2, found by the first run of `load:noisy`): the requests that its rate limit allows held every database connection. A store now holds at most half of a process's (`StoreShares`): beside a flood, another store's p95 went from 3.9 s to 0.24 s; 0.2 s is the target.
- **A connection that PostgreSQL ends inside a transaction, between two queries, ended the whole process**, as a failover would. Every connection's errors are listened to now (`connection.int.test.ts`).
- **Each failover could cost connections for good**: drizzle-orm 0.45 sends `begin` before the `try` that gives a connection back, so one that broke just then never returned to the pool. `drizzleOf` in `@sb/db` takes and gives back the connection itself.
- **A search engine that is too slow could end the API's process**: its client aborts with a symbol, which the tracing SDK cannot put into a text. Every span now takes any thrown value (`SafeExceptionProcessor` in `@sb/telemetry`).
- **Publishing the outbox again after the queues were lost** (infrastructure §10) did not work: each event waited for the one before it, which was lost too. `pnpm events republish <hours>` starts the streams again as well.
- **P7.7.3 as built:** pools, a time limit on statements, `storebuilder slow-queries`, and the review of the indexes, which added none. Autoscaling, a pooler and a read replica are not built, with what would change that, in infrastructure §11 (one server, ADR-023).

### P7-WP8 — Security hardening and trust & safety

**Covers:** NTF-003 · **Depends on:** P6 · **Spec:** [Security §11, §14–16][sec]

- [ ] P7.8.1 — Independent penetration test; critical and high findings fixed
- [ ] P7.8.2 — WAF and bot rules tuned from beta data; denial-of-service runbook
- [x] P7.8.3 — Acceptable-use policy, abuse signals and a report channel
- [x] P7.8.4 — Email deliverability: SPF, DKIM and DMARC for platform domains; custom sender domains with verification; bounce and complaint monitoring
- [x] P7.8.5 — Secret-rotation drill; least-privilege review; disclosure policy and `security.txt`
- [ ] Verify — the penetration-test report has no open critical or high findings

**Notes:**

- **P7.8.1 is not done:** it needs a tester from outside and a staging that they can reach. What they should look at first is security §4 and the open findings of its §8.
- **P7.8.2:** the runbook for a flood of requests is written ([incidents](../operations/incidents.md)). The limits are those of the application and the edge; there is no hosted firewall (decision of 2026-11-22). Tuning needs the traffic of a beta.
- **Reports** come from three places into one queue, which says which: staff, everybody (`/report-abuse` of the admin) and the platform's own hourly signals. A signal is never proof and stops nobody. The lists of borrowed names and throwaway mailboxes are short ones of ours, in `system/suspicion.ts`.
- **A sender address of one's own asks for one DNS record**, not for SPF: the record of the DKIM key proves the domain and signs the email, and the envelope stays the platform's, where returned emails are read. The advised DMARC record is not required.
- **It was tested without the internet:** the signature is checked against the published key as a mail server does it, and DNS answers are made up. No email was sent from a real domain yet; that is part of going live.
- **A complaint withdraws the consent to marketing** (`complaint`, a new source of consent). Many large providers send complaints only to senders who registered with them.
- **The rotation of `CREDENTIAL_KEYS` had no middle step:** nothing sealed old secrets again, so the old key could never go. `pnpm platform secrets rotate` does, and `key-rotation.int.test.ts` is the drill: a new key, everything sealed again, and the old one not needed. On the server it was not run.
- **The payment page's alert** that the PCI evidence left open (11.6.1) is `checkout-page` in `tools/infra`, run each night and after a release.
- **The [least-privilege review](../compliance/access-review.md)** has two open findings before launch: a credential of its own for imgproxy, and the names of the people with access.
- **Checked (2026-12-27):** the API's whole integration suite 2,815 of 2,815, the database's 58 of 58; unit tests of the API 2,789 of 2,789 (coverage: functions 80.09%, lines 86.1%), the admin 585, the storefront 536, the console 33, contracts 350, i18n 4,554, db 215, `tools/infra` 90, `tools/ci` 107; the type check of every package, the dependency rules, knip, ESLint and Prettier; the API's build; the alert rules with their tests; the admin's initial JavaScript at 291.8 kB of 300. The jobs `scheduled.trust_signals` and the key rotation are covered by integration tests alone, so they are left out of the unit floor like the other system jobs.
- **Not run:** the browser specs, `pnpm test:quality`, and `checkout-page` against a deployed storefront. **Open:** P7.8.1, P7.8.2 and the Verify, which need a tester from outside and the traffic of a beta.

### P7-WP9 — Marketing site, help center and language packs

**Covers:** I18N-003, PLT-008 · **Depends on:** P5 · **Needs decision:** D1, D4, D5 · **Spec:** [UX §2][ux]

- [x] P7.9.1 — `apps/web`: home, features, pricing, themes, legal pages
- [x] P7.9.2 — Sign-up funnel instrumentation; onboarding email sequence
- [x] P7.9.3 — Help center covering every GA feature; contextual help links; support channel
- [x] P7.9.4 — Language packs for admin, themes and emails for the launch market; translation workflow
- [x] P7.9.5 — Announcements in the admin; public status page linked
- [ ] Verify — the funnel dashboard is live; documentation covers all GA features

**Notes:**

- **The site** (`apps/web`, port 3001) is a Next.js process of its own without a session, a cookie or a script from elsewhere. Plans and themes come from the API (`GET /auth/v1/plans`, `/auth/v1/themes`), kept for five minutes and longer while the API is away, so the prices are those of `pnpm platform plans publish`. The badge under a store's footer leads to it (`WEB_URL` of the storefront).
- **The funnel** counts visits and opened sign-up pages by day in Valkey, without anything about who it was; from the account on, it is read from the database. The console's first page shows it, with the cohort of the last 30 days.
- **Onboarding emails** are four (`welcome`, `first_product`, `launch`, `first_order`), each once per store, only while it is still true, only to a verified owner who did not say no. A link at their end stops them without signing in; Account security starts them again.
- **The help center** has 41 articles, in English and Persian (`apps/web/content/help/`). The list is in `@sb/i18n/help`: a page of a store in the admin without an article, or an article in one language alone, fails a test. The support address and the status page are settings (`VITE_SUPPORT_EMAIL`, `VITE_STATUS_URL`): without them the help menu leaves them out.
- **Persian** covers the admin, the storefront's pages, emails, policies, sample data, the three themes (`base` 1.14.0, `atelier` and `bazaar` 1.2.0), the legal drafts, the site and the help center. The console stays in English. It was written by the developer and not read by a native speaker: that review is in [go-live](../operations/go-live.md). How translations are kept: [translation workflow](../engineering/05-translation.md), `pnpm i18n:changed`.
- **An account's language** is what it chose, and wins over the browser's. A locale such as `fa-IR` now finds the catalog of its language everywhere (`supportedLocale`); before, emails compared the whole tag.
- **Checks** (2026-12-27): API unit 2,808 and integration 2,829, database integration 58, admin 602, storefront 536, site 34, console 36, texts 4,594, all passing; the admin's first load is 294.1 of 300 kB, with Persian fetched only when it is asked for; the storefront within its JavaScript budget on every template; every theme's templates and sections through axe in both directions. The browser specs pass on desktop; on a phone's size those of the site, the admin and the journeys were run. **Not run:** the visual baselines, Lighthouse, the editor's timings, and the build of the site's image, which the pipeline does.
- **Verify is open** for one thing: the documentation covers every feature, but nobody who speaks Persian natively has read it. The funnel is live in the console and is tested; it has no real visitors yet.

### P7-WP10 — General availability

**Depends on:** P7-WP1 to P7-WP9 · **Spec:** [Roadmap §4][roadmap]

- [ ] P7.10.1 — Complete the go-live checklist at the end of this document
- [ ] P7.10.2 — Staged rollout: waitlist cohorts, then open sign-up; kill switches ready
- [ ] P7.10.3 — Launch watch for 72 hours; daily review for two weeks
- [ ] P7.10.4 — Post-launch review; re-baseline P8 and P9
- [ ] Verify — every M3 gate criterion is met and recorded

**Notes:**

- **Everything that opens the platform by steps is built; the opening itself is the owner's.** The flag `sign_up_by_invitation` closes sign-up to everybody but the invited, by password and by the identity provider alike; others join a waiting list on the admin's sign-up page; the console's Waitlist invites the next so many or one address, and each gets an email. Whom a merchant invites to a store gets in too.
- [Go-live](../operations/go-live.md) holds the plan: what people have to do, the drills, the steps with their conditions, the kill switches, and the watch of the first weeks. The conditions and numbers in it are a proposal for the owner to agree to.
- No task is ticked: the go-live checklist needs its evidence, the cohorts need merchants, and the watch and the review come after the opening. What the repository can show of the gate is in the [roadmap §4][roadmap].

---

## Phase 8 — Extensibility and ecosystem

Goal: others extend the platform — integrations, apps, themes. Gate: **M4 Ecosystem**.

### P8-WP1 — Public API program

**Covers:** API-004, API-007 · **Depends on:** P7 · **Spec:** [API design §4, §9, §12][api]

- [x] P8.1.1 — Store-scoped API tokens with permissions, rotation and last-used tracking
- [x] P8.1.2 — Developer portal: reference from OpenAPI, guides, changelog
- [x] P8.1.3 — Deprecation mechanics: `Deprecation` and `Sunset` headers; usage reports per client
- [x] P8.1.4 — Rate limits and usage analytics per token
- [ ] P8.1.5 — Published TypeScript SDKs for the Admin and Storefront APIs
- [x] Verify — a sample integration built only from the public documentation works end to end

**Notes:**

- **P8.1.5 is built but not published.** `packages/sdk` has typed clients for both APIs, builds, and is tested. Publishing it needs a name on npm and an account, which are the owner's; until then the portal says to ask support for the package.
- **Verify** is `apps/api/src/public-api.int.test.ts`: it runs the commands printed in the guide "Getting started" as they are, and the SDK's sample, a warehouse that keeps products and stock the same (`packages/sdk/examples/warehouse.ts`), as programs of their own against a running API. Both know an address, a store and a token, and nothing else.
- [ADR-026](../adr/0026-api-tokens-belong-to-the-store.md) decides whose tokens are, what they may never do, and why the SDK has a generator of its own: `openapi-typescript` still has no release for TypeScript 6.
- Deviation from the security document as it was: revoking a token asks for no fresh proof, so that stopping a leak never waits.
- The guides are in English in both languages of the site; the pages around them are translated. The permission `orders:export` can be given to a token but opens nothing: no route uses it, since the order export needs `orders:read` (P6-WP7).
- The documents say since this work package which credential a route needs. `CONTRACT_DIFF_POLICY` had an exception for that in this change alone, removed with P8-WP2. `response-required-property-added` stays: API design §9 counts new response fields as additive.
- No operation is deprecated yet, so the headers, the marks in the usage and the SDK's warning are shown by tests only. A merchant sees which of their tokens call a deprecated operation; a list across all stores, for the platform, is to be made with the first deprecation.

### P8-WP2 — Webhooks

**Covers:** API-005 · **Depends on:** P8-WP1 · **Spec:** [API design §11.3][api] · [Security §6.5][sec]

- [x] P8.2.1 — Subscriptions: API and admin screens; topic catalog
- [x] P8.2.2 — Delivery worker: signature, retries with backoff, dead letters, automatic disabling
- [x] P8.2.3 — Delivery log and manual replay
- [x] P8.2.4 — Destinations validated through the hardened fetcher
- [x] Verify — a receiver verifies signatures using only the documented procedure; private destinations are refused

Notes:

- The Verify is `webhooks.int.test.ts`: it takes the receiver out of the developers' guide (`apps/web/content/developers/webhooks.md`), runs it as a program of its own and lets it check what the worker sent, also with two secrets; a changed body, a wrong secret and an old signature are refused. A private address is refused when the webhook is saved, and one that a public name points to when a delivery goes out.
- The delivery log is the dead letter of a delivery: what was tried for 48 hours stays there as `failed` and can be sent again. The queue's own dead letters hold only runs that broke, and a run that is lost costs no delivery, since what is due is in the database.
- Webhooks are managed by people. An API token cannot make one: it would give a program a second way out for the store's data, which outlives the token. Apps get theirs with P8-WP3.
- 28 of the platform's events are topics. The others are left out on purpose; adding one is an additive change, taking one away is not.
- What happens while a store has no `api.access`, or a webhook is off, is not sent later.

### P8-WP3 — Apps platform

**Covers:** API-006 · **Depends on:** P8-WP2 · **Spec:** [API design §4][api]

- [x] P8.3.1 — OAuth 2.0 authorization code with PKCE; consent screen with scopes; token lifecycle
- [x] P8.3.2 — Custom single-store apps; install and uninstall events
- [x] P8.3.3 — Embedded apps in the admin: framed, with a signed session token and an interface bridge
- [x] P8.3.4 — Partner accounts and development stores
- [x] Verify — a sample app installs, reads only data within its scopes, and uninstalls cleanly

Notes:

- [ADR-027](../adr/0027-apps-are-oauth-clients-installed-per-store.md) decides how apps are registered, installed and trusted. The owner accepted it with this work package.
- The Verify is `apps.int.test.ts`: it takes the sample app out of the developers' guide (`apps/web/content/developers/apps.md`), runs it as a program of its own, installs it through the consent, lets it read products and be refused orders, sends it an event, opens its page with a session token, and uninstalls it.
- A partner's app can be installed only in stores of the partner's own organization until it is listed, which comes with P8-WP5. Custom apps work in their one store, whose plan needs `api.access`.
- Apps cannot do what is for people only, as with API tokens, and an app has no access that outlives the person's consent: what counts at each request is what the store gave and what the app is registered for now.
- Development stores are free, at most 10 for each partner, take test payments only and never launch. Handing one over to a merchant is not part of this work package.
- No end-to-end test in a browser covers the consent page and the framed page yet; the admin's component tests do, with a stand-in for the API.

### P8-WP4 — Theme SDK, CLI and theme updates

**Covers:** THM-015, THM-016 · **Depends on:** P7 · **Spec:** [Storefront §13, §17][theme]

- [x] P8.4.1 — ADR: execution model for third-party themes
- [x] P8.4.2 — CLI: scaffold, develop against a development store, theme check, package, submit
- [x] P8.4.3 — Theme updates: migration functions, a migrated draft for review, publish
- [x] P8.4.4 — Review pipeline: automated checks and manual review
- [x] Verify — a partner-style theme built only with the public SDK passes theme check and runs on a store

Notes:

- [ADR-028](../adr/0028-partner-themes-are-reviewed-and-built-in.md) decides that partners submit source, which is checked, reviewed by a person and built into the platform. The owner accepted it with this work package.
- The Verify is `partner-theme.int.test.ts`: it starts a theme with `sb-theme`, checks and submits it with an API token of a development store, installs and publishes it there as a release would, and opens its pages with the store's own product through the Storefront API. In a browser, the starter was not opened: `dev.test.ts` asks for its pages over HTTP.
- The tool and the theme SDK are not on npm: that waits for the owner's name and account, as P8.1.5 does. Until then a partner gets the packages from us.
- Development stores have `api.access` beside the trial's plan. Without it a partner could make no token to submit with, nor test an app's own tokens.
- Partners read a decision under **Develop apps**. The emails came with the marketplace (P8.5.2).
- `pnpm themes:diff` proves in CI that a minor version of a theme is additive (storefront §13). Our own themes have one major each, so a theme made for the tests is what goes through an update.

### P8-WP5 — Marketplace

**Covers:** API-009, PLT-009 · **Depends on:** P8-WP3, P8-WP4 · **Spec:** [Storefront §17][theme] · [Security §13–15][sec]

- [x] P8.5.1 — Listings for apps and themes: search, detail, install
- [x] P8.5.2 — Submission and review workflow in the platform console
- [ ] P8.5.3 — *(optional)* Paid listings and revenue share — requires a business and legal decision
- [x] Verify — a merchant installs a listed app and a listed theme without assistance

Notes:

- [ADR-029](../adr/0029-listed-apps-are-limited-to-what-was-reviewed.md) decides that a submission is a snapshot of the listing's text and of what the app asks for, and that stores of other organizations give a listed app no more than that. The owner accepted it with this work package.
- Merchants find apps under **Apps** in the admin, and themes in the theme catalog, which is the list of accepted themes: there is no second one. The site has no public page for the marketplace yet; its themes page shows the themes.
- An app's installation begins on the app's own site, because only the app knows its `state` and verifier. The marketplace gives it the store.
- Decisions on apps and on themes reach the partner by email (`email.review_decision`), also when the platform takes a listing down.
- P8.5.3, paid listings, was not built. It needs the owner's decision about contracts, tax and pay-outs.
- The Verify is `marketplace.int.test.ts`: a partner sends an app, staff send it back and then accept it in the console, and a merchant of another organization finds and installs it through the consent, and adds and publishes a listed theme, each step from what the API showed before. Nobody has watched a real merchant do it in a browser: that belongs with the sessions of P5.9.5.

### P8-WP6 — Storefront extensibility and headless kit

**Covers:** API-008 · **Depends on:** P8-WP3 · **Spec:** [Storefront §15][theme]

- [x] P8.6.1 — App blocks and app embeds in themes
- [x] P8.6.2 — App scripts and sandboxed pixels under consent categories
- [x] P8.6.3 — Headless starter kit on the Storefront API SDK
- [x] Verify — the starter kit completes a purchase against a store using only the public API

Notes:

- [ADR-030](../adr/0030-apps-reach-a-storefront-through-frames.md) decides that no code of an app runs in a store's page: blocks, embeds and pixels are pages of the app in sandboxed frames without an origin. So P8.6.2's "app scripts" are embeds and pixels, not script tags. The owner accepted it with this work package.
- A block asks for no consent, since the merchant places it as part of the page. A pixel always needs consent, and an embed may.
- A payment can now return to an origin that the publishable key is limited to; before, only the store's own domain was allowed, and no headless site could take one.
- The kit is `packages/headless-starter`. It is private in this repository until the owner decides about npm and a public download, as the SDK it stands on (P8.1.5).
- The Verify is `storefront-extensions.int.test.ts`: the kit's `src/shop.ts` buys once with cash on delivery and once at the test provider, through the SDK and a publishable key alone. The kit's pages are tested in jsdom against a fake client, not in a browser against a running API.

### P8-WP7 — Advanced admin

**Covers:** IDN-011, IDN-012, DSC-007, PAY-010 · **Depends on:** P7 · **Spec:** [Security §5][sec]

- [x] P8.7.1 — Custom roles
- [x] P8.7.2 — Passkeys for sign-in and as a second factor
- [x] P8.7.3 — Batches of unique discount codes
- [x] P8.7.4 — Risk signals and disputes on orders
- [x] P8.7.5 — Bulk editor and saved views
- [x] Verify — the authorization matrix covers custom roles; passkey flows are tested across browsers

Notes:

- **Own roles** (P8.7.1) are composed of every permission but the two of Owners, `store:transfer` and `store:close`. Nobody can put into a role, take out of one or give somebody a role with what they may not do themselves, so a role is no way to more than one has.
- **Passkeys** (P8.7.2) stand for the password and the second factor together, because each asks for a finger, a face or a PIN. An organization that requires a second factor still wants the authenticator app, so that nobody depends on one device. The platform console takes no passkeys. The admin converts WebAuthn's JSON itself: some browsers make passkeys and lack `parseCreationOptionsFromJSON` and `toJSON`. A new library, `@simplewebauthn/server`, checks the answers.
- **Unique codes** (P8.7.3) are on the discount, not discounts of their own: its conditions and limits hold for all of them.
- **Risk and disputes** (P8.7.4): neither Zarinpal nor Zibal tells of a risk or of disputes, so today staff record a dispute by hand. The way for a provider that does is built and tested with the fake one. A dispute moves no money on the platform.
- **The bulk editor** (P8.7.5) is two things: a job that makes the same change to chosen products or to all that a filter finds (`product_edit`), and a table for up to 25 chosen products. This is the bulk route that the follow-up of P2-WP7 left open. The admin's older bulk actions still send one request per product.
- **Saved views** belong to the team, not to a person. The person who saved one, or somebody with `store:manage`, deletes it.
- **The Verify**: the role × endpoint matrix (`authorization.int.test.ts`) has two roles of a store's own that together hold every permission that such a role may have. `e2e/tests/passkeys.spec.ts` runs in Chromium on both viewports, Firefox and WebKit, with Playwright's virtual authenticator; two jobs were added to CI for it. All four passed in CI on 2026-12-30 (pull request #99), with the integration tests that hold the matrix. They do not run on the development machine, where the live shop holds their ports.

---

## Phase 9 — Scale and advanced commerce

Not broken into work packages yet. The nine epics and the requirements they cover are in [Roadmap §5][roadmap]. Each epic gets its own section here when it is scheduled.

---

## Go-live checklist (M3)

Completed in P7-WP10. Every item needs evidence — a link to a report, a dashboard or a test run.

### Product

- [ ] Every must-have requirement of P1–P7 is done, or waived with a recorded reason
- [ ] Journeys J1 to J10 pass end to end on the production configuration
- [ ] Usability targets are met (NFR-USAB-01)
- [x] The first-party themes pass the quality matrix — `e2e/quality/themes.quality.ts`, in every pull request
- [ ] Pricing, plans and trial length are configured (decision D5)

### Engineering

- [ ] All mandatory suites are green and the quarantine list is empty
- [ ] Load, soak and fault tests passed at design capacity
- [ ] Performance budgets and Core Web Vitals targets are met on field data from the beta
- [ ] No open critical or high defects

### Security and compliance

- [ ] Penetration test: no open critical or high findings
- [ ] Threat model reviewed; isolation suite complete for every tenant route
- [x] MFA is available to merchants and enforced for platform staff — P7-WP5; `apps/api/src/system/console/console.int.test.ts`
- [ ] Legal documents are published, acceptance is tracked, sub-processors are listed
- [ ] Privacy tooling works end to end; retention jobs are running
- [ ] PCI evidence pack is complete
- [ ] Accessibility audit is remediated and the statement is published

### Operations

- [ ] Production infrastructure matches the reference topology
- [ ] SLO dashboards, alerts and the on-call rota are live; every alert links to a runbook
- [ ] Restore and disaster-recovery drills passed
- [ ] Status page is live; the incident process has been rehearsed
- [ ] Email authentication (SPF, DKIM, DMARC) passes; deliverability is monitored
- [ ] `STORES_DOMAIN` is on the Public Suffix List
- [ ] Cost budgets and alerts are configured

### Business and support

- [ ] Billing is live, invoices are correct, dunning is tested
- [ ] The help center covers all GA features; the support channel is staffed
- [ ] The marketing site and sign-up funnel are live and instrumented
- [ ] Abuse reporting and takedown are staffed
- [ ] Rollout plan, kill switches and rollback plan are agreed

[roadmap]: 01-roadmap.md
[vision]: ../product/01-product-vision-and-scope.md
[fr]: ../product/02-functional-requirements.md
[nfr]: ../product/03-non-functional-requirements.md
[ux]: ../product/04-ux-and-information-architecture.md
[arch]: ../architecture/01-system-architecture.md
[stack]: ../architecture/02-tech-stack.md
[data]: ../architecture/03-data-model.md
[api]: ../architecture/04-api-design.md
[theme]: ../architecture/05-storefront-and-theme-engine.md
[platform-cli]: ../operations/platform-cli.md
[flows]: ../architecture/06-commerce-flows.md
[sec]: ../architecture/07-security-and-compliance.md
[infra]: ../architecture/08-infrastructure-and-operations.md
[std]: ../engineering/01-engineering-standards.md
[test]: ../engineering/02-testing-strategy.md
[pipeline]: ../engineering/03-delivery-pipeline.md
