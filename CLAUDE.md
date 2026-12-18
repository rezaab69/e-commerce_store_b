# StoreBuilder — project instructions

Multi-tenant online store builder platform (working title "StoreBuilder", package scope `@sb/`).

**Current state:** Phase 1 complete, Phase 0 complete apart from P0-WP8; Phase 2 in progress: P2-WP1 (media: the `media` module, uploads through pre-signed URLs, inspection and SVG sanitizing in the worker, delivery through imgproxy, the nightly cleanup) and P2-WP2 (product core: the `catalog` module, products with options, variants and media, the variant matrix, rich-text sanitizing, the products API and events, the large seeded store) and P2-WP3 (inventory: the `inventory` module, locations, levels and the ledger, adjustments and counts, `inventory.level_changed`, the concurrency tests) and P2-WP4 (collections: manual and automated collections, the rule evaluator, matching in the worker's first event subscriber, `pnpm platform collections rebuild`) and P2-WP5 (search indexing: the `search` module, the Meilisearch adapter behind `SearchEngine`, product documents, the queue table and syncs on the `search-index` queue, reindexes with an index swap, the hourly consistency check, `pnpm platform search reindex`) and P2-WP7 (import and export: the `bulk` module, bulk jobs with a per-store cap, the product and stock CSV formats, dry runs and error reports, images by URL through the hardened outbound fetcher and its request-forgery corpus, the admin's import wizard, export dialog and job list) are complete; P2-WP6 (the admin catalog screens) is built and waits for its Verify walkthrough. Phase 3 has begun: P3-WP1 (the theme SDK: `packages/theme-sdk` with definitions and typed settings, the template document model and its validator, the manifest command, the primitives, the loader contract and the tagged data client, migrations, the theme import lint rule) and P3-WP2 (theme persistence: the `themes` module, the theme catalog and its registry sync, a minimal `themes/base`, the default theme installed at provisioning and by `pnpm platform themes install-default`, the themes Admin API with working copies and atomic publishing, `theme.published`) and P3-WP3 (the Storefront API's reading routes: the `storefront` module, service tokens, publishable keys and preview tokens, catalog and theme reads of published content only, filters and facets, `ETag`s and cache tags, the theme SDK's client over the contracts) and P3-WP4 (the storefront runtime: the host map and platform pages, the live and draft route trees, the route table, the template renderer with parallel loaders and a boundary per section, CSS variables from settings, draft mode, the test that public routes read no cookie or header) and P3-WP5 (the reference theme: `themes/base` 1.1.0 with global settings, two style presets and color schemes, its layout, home, product, collection, search, page and 404 sections, the product form with the variant in the address, theme styles and ICU text in the SDK, the theme playground, axe on every template and visual baselines in both directions) and P3-WP6 (navigation and theme settings: the `content` module with menus, their Admin API, default menus at provisioning and the Storefront API's menu route; the admin's menu editor and link picker, the settings form built from a theme's manifest for every setting type, Online store → Themes with publish and view store) and P3-WP7 (storefront search and filtering: the Storefront API's `/search` and `/search/suggest`, option filters and facets, the listing in the address through the SDK, the collection page's facets, sorting, paging and database fallback, the search page, predictive search through the store's `/search/suggest` and `@sb/theme-sdk/client`, `noindex` and canonical rules for listing views, base theme 1.3.0) and P3-WP8 (SEO and media performance: metadata, Open Graph and canonical URLs for every page, JSON-LD for the organization, the website, products and breadcrumbs, `robots.txt` and chunked sitemaps through the Storefront API's `/sitemap` routes, a placeholder color for every image measured by the worker through imgproxy, the curated self-hosted font catalog with subsets per script and the font picker, base theme 1.4.0) are complete. P3-WP9 (caching and invalidation: the storefront's shared cache of Storefront API answers in Valkey with tag invalidation by Valkey's clock, `@sb/contracts/shared-cache`, the worker's `storefront.invalidate_cache` subscriber and `storefront-cache` queue, `store.updated`, the `CdnProvider` port with `NoCdn`, the CDN policy per cache class from the proxy, stampede protection and `sb.storefront.cache.lookups`) is complete; its P3.9.6, the Public Suffix List, moved to P5-WP7 (decision D4). P1-WP1 (identity core: the `identity` module, the Auth API, account emails through the worker) and P1-WP2 (organizations and stores: the `tenancy` and `domains` modules, provisioning, the store lifecycle) and P1-WP3 (tenant context and isolation: the tenant interceptor, `TenantRepository`, tenant jobs, the isolation suite) and P1-WP4 (roles, permissions and staff: the permission catalog, invitations, members, `GET /me`, the role × endpoint matrix) and P1-WP5 (audit log and events: the audit tables and route annotation, the event contracts, the outbox relay, subscribers, dead letters, scheduled jobs, `pnpm events`) and P1-WP6 (API platform concerns: rate limits, browser rules, idempotency keys, list helpers, optimistic concurrency, contract checks) and P1-WP7 (entitlements and feature flags: the `billing` and `platform` modules, development plans and trials, `EntitlementsService`, OpenFeature flags, `pnpm flags`, cache invalidation over Valkey) and P1-WP8 (admin shell and onboarding: the authentication screens, the create-store wizard, the shell, Settings → General and Staff & permissions, the shared patterns in `@sb/ui`, journeys J1 and J7) and P1-WP9 (platform operations: `pnpm platform`, the demo seed, the first runbook in `docs/operations/`) are complete. Phase 0: P0-WP1 (repository, tooling, `@sb/core`), P0-WP2 (local services, bootstrap, environment schemas), P0-WP3 (API skeleton: `apps/api`, `@sb/contracts`, `pnpm gen:module`), P0-WP4 (database: `@sb/db`, `@sb/testing`) and P0-WP5 (front ends: `apps/admin`, `apps/storefront`, `@sb/ui`, `@sb/i18n`, `@sb/api-client`, `e2e`) and P0-WP6 (CI and quality gates: `.github/`, `tools/ci`, container images) and P0-WP7 (observability: `@sb/telemetry`, the API's telemetry preload, the local telemetry profile) are complete. P0-WP8 (staging) is deferred until before the M1 gate: for now the platform must not depend on AWS, Cloudflare or a similar hosted service (decision of 2026-11-22). Next: **P2-WP6**'s Verify walkthrough, then **P3-WP10**. Changes reach `main` only through pull requests whose checks pass (`docs/engineering/03-delivery-pipeline.md`). Update this line when a phase completes.

## Source of truth

- **What to do next:** `docs/delivery/02-implementation-checklist.md`
- **Plan and gates:** `docs/delivery/01-roadmap.md`
- **Requirements:** `docs/product/02-functional-requirements.md`, `docs/product/03-non-functional-requirements.md`
- **Design:** `docs/architecture/` (system, tech stack, data model, API, storefront and themes, commerce flows, security, infrastructure)
- **How to write code here:** `docs/engineering/01-engineering-standards.md`, `docs/engineering/02-testing-strategy.md`
- **Why things are the way they are:** `docs/adr/`
- **Vocabulary:** `docs/glossary.md`

## Working protocol

1. Take the first unchecked work package whose dependencies are complete, or the one the user names. One work package at a time; do not start later scope early.
2. Read the work package and the specification sections it links to before writing code. Do not re-decide what an ADR decided; if a decision looks wrong, propose a superseding ADR first.
3. Read the current documentation of a library before first using it — the stack uses very recent major versions (see `docs/architecture/02-tech-stack.md` §3 and §6).
4. Tests first for domain logic. Never weaken or delete a test to make it pass.
5. Run the work package's **Verify** step and report the real output. A check that was not run is reported as not run.
6. In the same change: tick the tasks, update the checklist's progress table, add a `Notes:` line for deviations, and update any specification the implementation changed.
7. Ask before irreversible or outward-facing actions: pushing, deploying, deleting data, calling paid services.

## Rules that are never broken

- Every data-plane table has `store_id`, forced row-level security, and composite foreign keys; every tenant query runs inside `withStore()`.
- Money is integer minor units plus a currency; all amounts are computed by `packages/pricing`.
- The admin and the storefront use only the public API contracts in `packages/contracts`.
- Card data never reaches platform systems — provider-hosted fields only.
- A module imports another module only through its `index.ts`; it never touches another module's tables.
- No database transaction stays open across a network call.
- User-facing text is externalized (ICU); layouts use logical CSS properties and work right-to-left.
- Outbound requests to user-supplied addresses go through the hardened fetcher.

## Commands

Run from the repository root; every command works on Windows, macOS and Linux.

| Command | Does |
| --- | --- |
| `pnpm install` | Installs dependencies and the Git hooks; pnpm switches itself to the version in `packageManager` |
| `pnpm lint` | ESLint in every package, Prettier check, dependency rules (dependency-cruiser), unused code (knip) |
| `pnpm typecheck` | Type-checks every package |
| `pnpm test` | Unit and property tests with coverage floors |
| `pnpm test:integration` | Integration tests against PostgreSQL and Valkey containers, and object storage, imgproxy and Meilisearch for the API (needs Docker, not `pnpm infra:up`) |
| `pnpm db:migrate` · `db:seed` · `db:check` · `db:generate` | Apply migrations to the local database; seed the demo organization (users and password in `docs/operations/platform-cli.md`); drizzle-kit check and the migration lint; write a migration from schema changes (review it, see `packages/db/README.md`) |
| `pnpm format` | Formats with Prettier (Markdown excluded) |
| `pnpm --filter @sb/core test` | Runs one package's task |
| `pnpm dev` | Runs the API and the worker (`http://127.0.0.1:4000`), the admin (`http://localhost:5173`) and the storefront (`http://<handle>.stores.localhost:3000`) in watch mode |
| `pnpm test:e2e` | Playwright smoke tests with axe, on desktop and mobile; needs `pnpm infra:up` and, once, `pnpm --filter @sb/e2e install-browsers`; reuses the servers of `pnpm dev` |
| `pnpm build` | Builds the API, the admin (`dist/`) and the storefront (`.next/`) |
| `pnpm openapi` | Writes the OpenAPI 3.1 documents generated from the contracts to `apps/api/dist/openapi/` |
| `pnpm api:diff [ref]` | Compares the OpenAPI documents with those of `ref` (default `origin/main`); fails on a breaking change (needs Docker) |
| `pnpm coverage:report` · `check:budgets` | Every package against its coverage floors (after `pnpm test`); the admin's initial JavaScript against its budget (after `pnpm build`) |
| `pnpm security:audit` · `security:licenses` · `security:secrets` · `security:code` · `security:workflows` | The pipeline's security gates; the last three run scanners in Docker. Policies and exceptions: `tools/ci/src/policy.ts`; pipeline: `docs/engineering/03-delivery-pipeline.md` |
| `pnpm gen:module <name>` | Scaffolds a backend module; the name must be placed in `apps/api/module-tiers.json` first |
| `pnpm events [status \| dead-letters \| retry <id> \| retry --all \| discard <id>]` | Inspects the outbox and the queues; lists, retries or discards dead letters |
| `pnpm flags [list \| set <key> <options> \| remove <key>]` | Lists, creates, switches, targets and removes feature flags without a release; audited, and every running process follows at once |
| `pnpm platform [organizations find \| stores find \| show \| set-status \| collections rebuild \| search reindex \| themes install-default \| staff list \| grant \| revoke]` | Finds organizations and stores, shows a store, changes its status with a reason, rebuilds a store's automated collections, reindexes a store's or every store's search documents, installs the default theme in stores without one, manages platform staff; every command audited (runbook: `docs/operations/platform-cli.md`) |
| `pnpm infra:up` | Starts the local services in Docker, waits until healthy, runs the idempotent bootstrap, reports status |
| `pnpm infra:status` · `infra:logs` · `infra:bootstrap` · `infra:down` · `infra:reset` | Health report; follow logs; re-run the bootstrap; stop (data kept); delete all local data and start fresh |

Local settings and their defaults are in `.env.example` (overrides in `.env`) for the services and in `apps/api/.env.example` (overrides in `apps/api/.env`) for the API; the local setup guide is in `README.md`.
