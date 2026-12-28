# Tech Stack

> **Status:** Baseline v1.0 · **Date:** 2026-11-15 · **Related:** [System architecture](01-system-architecture.md) · [Decision records](../adr/0001-foundational-decisions.md) · [Engineering standards](../engineering/01-engineering-standards.md)

## 1. Selection criteria

1. **One language end to end.** TypeScript for the backend, both front ends, themes, contracts and tooling, so types and validation are shared rather than duplicated.
2. **Proven for money and data.** PostgreSQL as the only system of record; mature, widely deployed libraries on the payment and identity paths.
3. **Replaceable at the edges.** Anything provider-specific sits behind a port ([architecture §13](01-system-architecture.md#13-integration-ports)).
4. **Operable by a small team.** Managed services where they exist; few moving parts; everything runs locally in containers.
5. **Actively maintained and compatible today.** Versions below were checked against the package registry on the date of this document, including their declared compatibility with each other.

## 2. The stack

Versions are the latest stable releases observed on **2026-11-15**. Exact versions are pinned in the lockfile created in P0-WP1.

### Platform and language

| Concern | Choice | Version line | Notes |
| --- | --- | --- | --- |
| Runtime | Node.js | 26 LTS | Active LTS since October 2026 |
| Language | TypeScript, strict | **6.0.x** | Deliberately not 7.x — see §3.1 |
| Package manager | pnpm workspaces | 12.x | The `packageManager` field pins the exact version; the catalog declares every dependency version once |
| Task runner | Turborepo | 2.x | Cached `build`, `lint`, `typecheck`, `test` |

### Backend

| Concern | Choice | Version line | Notes |
| --- | --- | --- | --- |
| Framework | NestJS on the Fastify adapter | 12.x / Fastify 5.x | Dependency injection and module system suit a modular monolith |
| Validation and contracts | Zod | 4.x | Route and event contracts in `packages/contracts`; OpenAPI derived from them — see §3.2 |
| Database access | Drizzle ORM + drizzle-kit, `pg` driver | 0.45.x / 0.31.x | SQL-first, typed, migrations as reviewable SQL — see §3.3 |
| Queues | BullMQ | 6.x | On Valkey |
| Valkey client | ioredis | 6.x | BullMQ's client; also the API's, for readiness, caches and rate limits |
| Logging | pino | 10.x | Structured JSON with redaction |
| Password hashing | `@node-rs/argon2` | 2.x | Argon2id |
| MFA and passkeys | `otplib` (P7), `@simplewebauthn/server` (P8) | 13.x / 14.x | Small audited primitives, not an auth framework ([ADR-007](../adr/0001-foundational-decisions.md)) |
| Email templates | The runtime's own layout (`runtime/email/layout.ts`) with ICU texts | — | Merchants edit the subject, title and text with named variables only (P6-WP6), so no template engine or React Email is needed |
| Documents | pdfkit, with fontkit and bidi-js; Inter, Vazirmatn and Frank Ruhl Libre from `@fontsource` | 0.21.x / 3.x / 1.x | Invoices and packing slips behind `PdfRenderer`, made in the API without a rendering service, right-to-left included (P6-WP7) |
| Returned email | imapflow | 2.x | Reads the bounce mailbox over IMAP (ADR-022) |
| Feature flags | OpenFeature server SDK | 1.x | Database-backed provider first |
| Object storage client | AWS SDK v3 S3 client and pre-signer | 3.x | Works with any S3-compatible store |
| Search client | meilisearch-js | 0.63.x | Behind the `SearchEngine` port (from P2-WP5) |
| Upload inspection and rich text | image-size; DOMPurify on jsdom | 2.x; 3.x on 31.x | Type and dimensions from the header, without decoding; SVG sanitized (security §6.4); rich text sanitized on write (security §6.1, from P2-WP2) |
| Payments (second adapter) | None: Zibal's JSON API through `fetch` | — | Behind `PaymentProvider` ([ADR-024](../adr/0024-zibal-second-gateway.md)); how to add another: [adapter guide](../engineering/04-payment-adapters.md) |
| Payments (reference adapter) | None: Zarinpal's JSON API (v4) through `fetch` | — | Behind `PaymentProvider` ([ADR-021](../adr/0021-zarinpal-reference-gateway.md)). `BillingProvider` still assumes Stripe Billing, to be settled before P7 (D6) |

### Data and infrastructure services

| Concern | Choice | Version line | Notes |
| --- | --- | --- | --- |
| System of record | PostgreSQL | 18 | Row-level security, native `uuidv7()`, partitioning |
| Cache, rate limits, queues | Valkey | 9.x | Redis-protocol compatible and permissively licensed; Redis 8.x is an acceptable substitute |
| Search | Meilisearch | 1.5x | Typo tolerance, facets, simple operations |
| Object storage | S3-compatible | — | Managed in production; RustFS 1.x locally — see §3.7 |
| Image transforms | imgproxy | 4.x | Signed URLs; WebP output (the open-source build cannot write AVIF, §3.14) |
| Email capture | Mailpit | 1.x | Development and staging |

### Front ends

| Concern | Choice | Version line | Notes |
| --- | --- | --- | --- |
| UI library | React | 19.x | Shared by admin and storefront |
| Admin build and routing | Vite + TanStack Router | 8.x / 1.x | Static single-page app; type-safe routes and URL state ([ADR-012](../adr/0001-foundational-decisions.md)) |
| Admin server state | TanStack Query | 5.x | With the typed API client |
| Admin tables and forms | TanStack Table, React Hook Form | 9.x / 7.x | Forms validated with the same Zod contracts as the API |
| Editor state and rich text | Zustand, Tiptap | 5.x / 3.x | Patch-based history for undo and redo |
| Drag and drop | `@atlaskit/pragmatic-drag-and-drop` | 4.0.1 | Pointer only; keys and menus are ours. See §3.4 |
| Storefront framework | Next.js, App Router | 16.x | Server rendering, streaming, tag-based caching ([ADR-006](../adr/0001-foundational-decisions.md)) |
| Styling | Tailwind CSS | 4.x | Logical-property utilities for right-to-left |
| Components | shadcn/ui on accessible headless primitives | — | Source lives in `packages/ui` |
| Internationalization | `use-intl` (admin), `next-intl` (storefront) | 4.x | Same ICU message catalogs in both; next-intl from P3 (§3.9) |
| Icons and charts | lucide-react, Recharts | 1.x / 3.x | — |

### Quality and delivery

| Concern | Choice | Version line | Notes |
| --- | --- | --- | --- |
| Unit and integration tests | Vitest, Testcontainers | 5.x / 12.x | Real PostgreSQL and Valkey in integration tests |
| Property-based tests | fast-check | 4.x | Money, tax, discounts, inventory |
| End-to-end tests | Playwright, `@axe-core/playwright` | 1.6x / 4.x | Journeys, accessibility, visual regression |
| API mocking in UI tests | MSW | 3.x | — |
| Load tests | Grafana k6 | — | Standalone binary |
| Linting and formatting | ESLint + typescript-eslint, Prettier | 10.x + 8.x / 3.x | Type-aware rules |
| Architecture rules | dependency-cruiser, knip | 18.x / 6.x | Module boundaries; unused code |
| Git hooks and commits | lefthook, commitlint | 2.x / 21.x | Conventional Commits |
| Observability | OpenTelemetry JS SDK (`sdk-trace`, `sdk-metrics`, OTLP/HTTP exporters), Sentry-compatible error tracking through `@sentry/core` | 3.x (SDK) · 0.301.x (instrumentation) / 11.x | Vendor-neutral export; shared by the servers in `@sb/telemetry` — see §3.11 |
| API reference UI | Scalar | 1.x | Rendered from generated OpenAPI |
| External SDK types | Own generator (`packages/sdk/scripts`) | — | For the published SDKs (P8-WP1), from the OpenAPI documents ([ADR-026](../adr/0026-api-tokens-belong-to-the-store.md)) |
| CI/CD | GitHub Actions, Docker, OpenTofu or Terraform | — | Default per decision D7; the pipeline is in [delivery pipeline](../engineering/03-delivery-pipeline.md) |
| Security scanning | gitleaks, Semgrep Community Edition, `pnpm audit`, an in-house license check; actionlint and zizmor for workflows | 8.x / 1.x / — / — / 1.x | Run in containers pinned by digest (`tools/ci`), the same locally and in CI — see §3.10 |
| API contract diff | oasdiff | 1.x | Breaking changes between OpenAPI documents (API design §9) |
| Images and bill of materials | Docker multi-stage builds on Node.js slim images; Syft | — / 1.x | SPDX bill of materials per image |
| Dependency updates | Dependabot | — | Weekly, grouped; minor and patch npm updates merge automatically when CI is green |
| Reference hosting | AWS managed services + Cloudflare edge | — | Portable by design ([ADR-015](../adr/0001-foundational-decisions.md)) |

## 3. Compatibility constraints found on 2026-11-15

These were read from published package metadata. They are the reason for several choices above and must be re-checked before the related upgrade.

### 3.1 TypeScript stays on 6.0.x

The registry's `latest` TypeScript is 7.0.2, but the toolchain this stack depends on has not adopted it:

| Package | Declared TypeScript requirement |
| --- | --- |
| `@nestjs/cli` 12.0.13 | depends on `typescript ~6.0.2` |
| `@nestjs/swagger` 12.1.2 | peer `^5.5.0 \|\| ^6.0.0` |
| `typescript-eslint` 8.72.2 | peer `>=4.8.4 <6.1.0` |

**Decision:** pin `typescript ~6.0.3` for the whole workspace. **Revisit** when typescript-eslint and the NestJS tooling declare TypeScript 7 support; the upgrade is then a tooling change with no code impact.

### 3.2 The contract layer is in-house

The usual bridges between Zod and NestJS do not support the current major versions:

| Package | Declared support |
| --- | --- |
| `nestjs-zod` 5.6.0 | NestJS `^10 \|\| ^11` — not 12 |
| `@ts-rest/nest` 3.52.1 | NestJS up to 11, Zod 3; last published June 2025 |

**Decision:** a small in-house layer in `packages/contracts` and `apps/api`: a route contract is a plain object (method, path, Zod schemas for parameters, query, body and responses, required permission); one decorator binds a controller method to a contract and applies validation; an OpenAPI 3.1 document is generated from the contracts using Zod's JSON Schema output. First-party clients infer their types from the same contracts, so there is no code generation step and no drift. This removes a third-party dependency from the most central seam of the system.

### 3.3 Drizzle is pre-1.0

`drizzle-orm` `latest` is 0.45.4 (actively released); 1.0 is in beta (`1.0.0-beta.22`).

**Decision:** use the 0.45 line. All ORM usage is confined to `packages/db` and each module's `infrastructure/` folder, so the eventual move to 1.0 is contained. Migrations are plain SQL files, which no ORM change can invalidate.

### 3.4 Drag and drop moves the pointer's way only

The editor needs nested sortable lists in which everything also works by keyboard and is announced (NFR-A11Y-02). The spike of P5-WP2 (2026-12-24) compared the three candidates that are maintained; sizes are the parts we would use, minified and gzipped, without React:

| Candidate | Size | Keyboard and screen readers | Verdict |
| --- | --- | --- | --- |
| `@atlaskit/pragmatic-drag-and-drop` 4.0.1 (Apache-2.0) | 7.1 kB | None; it leaves them to the application | **Chosen** |
| `@dnd-kit/react` 0.5.4 (MIT) | 39.1 kB | A keyboard sensor that moves an item over the screen in steps of pixels | Still 0.x |
| `react-aria-components` 1.23.0 (Apache-2.0) | 76.7 kB | Complete | A second component system beside Radix |

`@dnd-kit/core` 6.3.1 has had no release since December 2024 and was left out.

**Decision:** the pointer drags with Pragmatic drag and drop, on the browser's own drag and drop. Moving by keyboard is no imitation of dragging but a command: Alt with an arrow key, or "Move up" and "Move down" in the element's menu, which also give the pointer an alternative to dragging (WCAG 2.2, 2.5.7). Every way makes the same change (`apps/admin/src/editor/structure-actions.ts`), moves focus with the element and announces its new position. Replacing the library touches one file, `use-sortable.ts`.

### 3.5 Runtime requirements are satisfied

Vitest 5 requires Node `^22.12 || ^24 || >=26`; ESLint 10 requires `^20.19 || ^22.13 || >=24`; NestJS 12 requires `>= 20`; Next.js 16 requires `>= 20.9`. Node 26 LTS satisfies all of them.

### 3.6 Findings when the stack was pinned (P0-WP1, 2026-11-16)

P0-WP1 installs the tooling at the exact versions in the catalog of `pnpm-workspace.yaml`; every other package is added to the catalog by the work package that first uses it. The complete table in §2 was also resolved together in a scratch project: every version line resolves, and the findings are these.

| Finding | Consequence |
| --- | --- |
| Node.js 25 and later no longer bundle Corepack | pnpm reads the `packageManager` field and downloads that version itself (its `pmOnFail` setting defaults to `download`) |
| pnpm 12 fails an install when a dependency has a build script that was not reviewed (`strictDepBuilds`), and installs no version published less than a day ago (`minimumReleaseAge`) | Every dependency with a build script gets an explicit decision in `allowBuilds`; a new release becomes installable after 24 hours |
| Vitest 5 requires `vite` as a peer dependency | `vite` is in the catalog from P0-WP1, before the admin app needs it |
| `openapi-typescript` 7.13 declares a peer of `typescript ^5` | Checked again on 2026-12-28: still no release for TypeScript 6. Not used; the SDK has a generator of its own (ADR-026) |
| `@react-email/components` 1.0 depends on per-component packages that are deprecated | Not used: the runtime's own layout is enough (§2) |
| `drizzle-kit` 0.31 depends on the deprecated `@esbuild-kit` loaders | No action: a development-time dependency, expected to change with Drizzle 1.0 (§3.3) |

### 3.7 Findings when the local services were pinned (P0-WP2, 2026-11-16)

The container images are pinned to exact versions in `infra/docker/compose.yaml`: PostgreSQL 18.7, Valkey 9.1.3, Meilisearch 1.56.2, RustFS 1.1.0, imgproxy 4.0.27 and Mailpit 1.33.1. The staging server runs the same versions (`infra/staging/compose.platform.yaml`; a test in `tools/ci` compares them), and besides Caddy 2.11.9, Prometheus 3.9.1, Alertmanager 0.35.1, node exporter 1.13.1 and Grafana 13.4.1 (AGPL, run unchanged as a tool of the operators).

| Finding | Consequence |
| --- | --- |
| MinIO's community edition is no longer maintained: it stopped publishing images in 2025 and its repository was archived in 2026 | The local object storage is RustFS 1.0 (Apache 2.0, S3-compatible). Before it was chosen, a scripted check passed against it: bucket creation, bucket CORS, a browser-style pre-signed upload and its preflight, rejection of a tampered signature and of a different content type, refusal of anonymous reads, and imgproxy reading and converting an original |
| RustFS serves path-style requests only, unless `RUSTFS_SERVER_DOMAINS` is set | Local S3 clients set `forcePathStyle: true` |
| The AWS SDK's pre-signer signs only the `host` header by default | Upload slots (P2) pass `signableHeaders: new Set(['content-type'])`, so an upload cannot use a different content type than the one checked when the slot was issued |
| Recent AWS SDK versions add checksum headers to every request by default | Clients of S3-compatible stores set `requestChecksumCalculation` and `responseChecksumValidation` to `WHEN_REQUIRED` |
| PostgreSQL 18 images keep their data in a version-specific directory | The volume is mounted at `/var/lib/postgresql`, not at `/var/lib/postgresql/data` |
| imgproxy 4 removed deprecated settings but kept the S3 ones, and added `IMGPROXY_S3_ALLOWED_BUCKETS` | Local imgproxy reads only from the media bucket |
| Images follow the 24-hour rule of npm packages (§5) | Meilisearch is pinned to 1.56.2: 1.57.0 was released the same day |

### 3.8 Findings when the API skeleton was built (P0-WP3, 2026-11-17)

Pinned: NestJS 12.5.0 (12.5.1 was less than a day old), Fastify 5.12.8 (the version NestJS's adapter pins), pino 10.4.0, BullMQ 6.7.6 with ioredis 6.0.0, pg 8.23.1 and Scalar's Fastify plugin 1.78.1.

| Finding | Consequence |
| --- | --- |
| NestJS 12 ships its core packages as ES modules and validates Standard Schema (such as Zod) per parameter with `StandardSchemaValidationPipe` | The contract layer of §3.2 stays: one decorator validates the whole request against its contract and maps failures to problem details; the per-parameter pipe would scatter a contract over several decorators |
| NestJS's dependency injection needs legacy decorators with emitted metadata, which Node.js type stripping cannot run | `apps/api` is compiled by `tsc` (preset `nest-app.json`) with `rewriteRelativeImportExtensions`. The workspace packages it imports are not emitted and stay TypeScript, which Node.js runs. Vitest needs no plugin: Vite 8's Oxc transformer emits decorator metadata when the tsconfig enables it |
| NestJS always applies a route's fixed status (`@HttpCode` or the method's default), but sends a returned Web `Response` with that response's own status | `reply(contract, status, body)` returns a `Response` for a declared status other than the success status, such as the `503` of `/readyz` |
| Fastify parses `text/plain` by default and NestJS adds form bodies, which browsers can send across sites | NestJS is created with `bodyParser: false` and the text parser is removed: JSON only; other bodies answer 415 |
| Fastify 5.12 deprecates `disableRequestLogging` | Fastify's own logger is off (`logger: false`); the request pipeline logs one line per request instead |
| On close, Fastify closes idle connections, but a keep-alive connection whose request was in flight stays open until its idle timeout (72 s) | While closing, responses carry `Connection: close`; otherwise every graceful shutdown would end in the forced exit |
| BullMQ 6 made its backend pluggable (Redis or PostgreSQL): ioredis is an optional peer now, and legacy repeatable jobs are gone | `ioredis` is a direct dependency; recurring work (P2 and later) uses Job Schedulers. ioredis 6 keeps v5 reply shapes by default (`replyMapping: 'legacy'`) |
| `@nestjs/bullmq` 12 supports BullMQ 6, but the job rules of system architecture §10.3 (a payload schema checked by producer and worker; tenant context from P1.3.3) sit between producer, queue and processor | A thin in-house layer instead: `defineJob`, `enqueueJob`, and a worker host that dispatches by job name |
| BullMQ's `msgpackr` has an optional native accelerator with an install script | `allowBuilds` declines it (`msgpackr-extract: false`); prebuilt binaries arrive as optional dependencies, and msgpackr works without any |
| pino 10 replaced `fast-redact` with `@pinojs/redact` | The redaction list covers each key at the top level and under up to four levels of objects; a test logs every key and checks that no value appears |
| Scalar's Fastify plugin serves its own browser bundle | The reference UI loads nothing from third-party hosts |

### 3.9 Findings when the front ends were built (P0-WP5, 2026-11-17)

Pinned: React 19.3.1, Next.js 16.4.6, Vite plugin for React 6.3.0, TanStack Router 1.170.46 with its plugin 1.169.0, TanStack Query 5.107.1 (5.107.2 was less than a day old), Tailwind CSS 4.3.5, `radix-ui` 1.8.1, use-intl 4.15.1, lucide-react 1.73.0 (1.74.0 was less than a day old), Playwright 1.65.1 with `@axe-core/playwright` 4.14.0, Testing Library 16.3.3 and jsdom 31.0.1.

| Finding | Consequence |
| --- | --- |
| next-intl 4.15 depends on `@swc/core`, `@parcel/watcher` and a message extractor, which bring native binaries and install scripts | The storefront's only translated page in P0 uses `createTranslator` from use-intl, the core of next-intl, with the same catalogs. next-intl itself joins with the store pages of P3, whose request-scoped locale it serves; its install scripts get their `allowBuilds` decisions then |
| `eslint-plugin-jsx-a11y` was last released in 2024 and does not declare ESLint 10 support | Not used. React code is linted with ESLint React (`@eslint-react/eslint-plugin` 5, which includes the React Compiler and hooks rules) and custom rules against literal text and physical layout utilities (`createReactConfig` in `@sb/config`). Accessibility is checked with axe on every screen in the end-to-end tests |
| Radix ships one package, `radix-ui`, with every primitive as a namespace (`Dialog`, `Select`, `Toast`) | `packages/ui` depends on it alone; the toast is Radix's, so no separate toast library is needed |
| Tailwind CSS 4 is configured in CSS: a shared theme is a stylesheet with `@theme`, and `@source` in an imported stylesheet resolves against that stylesheet | `@sb/ui/styles.css` is the preset: tokens as CSS variables (`light-dark()` for the dark theme), the theme mapped from them, and `@source` for its own components. Default colors are removed, so only tokens exist |
| Next.js 16.4 keeps a proxy rewrite inside the server only when the rewrite's origin equals the hostname the server was started with, but gives the proxy a URL with the hostname `localhost` | The storefront starts without `--hostname` (or with `0.0.0.0` in a container, which Next.js treats as `localhost`). With `127.0.0.1` every rewrite fails with 500, whether built from `request.url` or `request.nextUrl` |
| `next build` no longer lints, `next lint` is gone, and `next typegen` writes route types and `next-env.d.ts` | The storefront's `typecheck` is `next typegen && tsc --noEmit`; `next-env.d.ts` and `.next/` are not committed |
| The TanStack Router plugin generates `src/routeTree.gen.ts` on every `vite` and `vite build` | It is committed, so that type checks run without a build, and excluded from ESLint and Prettier |
| The admin's production bundle is 168 KB gzip of JavaScript; Vite warns about chunks above 500 KB before compression | Within the 300 KB budget of NFR-PERF-05; routes are split per file (`autoCodeSplitting`). The budget becomes a CI gate with P0-WP6 |
| Playwright's request API resolves names through the operating system, which may not resolve subdomains of `localhost`; browsers resolve them themselves | Pages are opened at `http://<handle>.stores.localhost:3000`; requests without a browser send the store host in the `Host` header |

### 3.10 Findings when the pipeline was built (P0-WP6, 2026-11-18)

Pinned by commit: `actions/checkout` 7.0.1, `pnpm/setup` 3.2.0, `actions/cache` 6.1.0, `actions/upload-artifact` 7.0.2, `docker/setup-buildx-action` 4.4.1, `docker/build-push-action` 7.4.0, `anchore/sbom-action` 0.24.3 with Syft 1.57.1 (1.57.2 was less than a day old), `dependabot/fetch-metadata` 3.1.0. Pinned by digest: Node.js 26.13.1 (`trixie-slim`), gitleaks 8.30.1, Semgrep 1.185.0, actionlint 1.7.12, zizmor 1.32.0, oasdiff 1.38.0.

| Finding | Consequence |
| --- | --- |
| `pnpm/setup`, the successor of `pnpm/action-setup`, installs pnpm's native executable and the Node.js version of `.nvmrc`, runs the frozen install, and caches the store, pnpm itself and pnpm's lockfile verification | One step per job instead of three |
| GitHub's dependency graph does not read the two-document lockfile that pnpm 12 writes when `packageManager` pins pnpm, so GitHub raises no Dependabot alerts or security updates for npm packages | `pnpm security:audit` runs on every change and nightly |
| Dependabot supports pnpm 12 and catalogs and applies a three-day cooldown by default; zizmor flags any cooldown under seven days | Dependabot rather than a third-party application, with a seven-day cooldown: above pnpm's one-day `minimumReleaseAge`, and long enough for most compromised releases to be found and pulled |
| `pnpm audit` reports a high advisory for picomatch up to 4.0.7, the latest version (ReDoS, GHSA-fc5q-39xc-vjpf, no fix published), and moderate ones for glob, minimatch and esbuild, all reached through build, lint and test tools | The audit blocks high and critical advisories unless a reviewed exception covers them for at most 30 days; picomatch has one until 2026-12-17 |
| CodeQL and GitHub's dependency review are free only for public repositories; `gitleaks-action` needs a license for organizations, the gitleaks program does not | Static analysis with Semgrep Community Edition and gitleaks from its image; both work on any repository and on a developer's machine |
| Semgrep's community rules flagged two false positives on first run: a string comparison with a variable named `token` (timing attack) and a regular expression built from an escaped constant (ReDoS) | Suppressed on their lines with the rule and the reason; the rules stay on |
| `@sb/config` declared ESLint, typescript-eslint and ESLint React as dependencies, so a production install of the API brought them, and TypeScript, along | They are development dependencies of `@sb/config`; the workspace still installs them for every package's lint |
| Node.js refuses to strip types from files inside `node_modules`, which is where `pnpm deploy` copies workspace packages | The API image keeps the workspace layout: the packages as source beside a production-only `node_modules` |
| `pnpm fetch` places every package of the lockfile in `node_modules/.pnpm`, and a later filtered install links what its projects need without removing the rest: the first API image was 1.49 GB, with Next.js and Playwright in it | After compiling, the build deletes `node_modules` and installs the production dependencies again from the store, offline: 510 MB, of which the Node.js base image is 355 MB |
| Next.js's `output: 'standalone'` creates symbolic links, which Windows allows only with Developer Mode or elevation | `next.config.ts` enables it only when `STOREFRONT_OUTPUT=standalone`, which the image sets |
| Docker Desktop on Windows reads bind-mounted files slowly | Semgrep takes about fifteen minutes locally on Windows, a few on a Linux runner |

### 3.11 Findings when observability was built (P0-WP7, 2026-11-21)

Pinned: OpenTelemetry JS `@opentelemetry/api` 1.10.0, SDK packages 3.1.1 (`sdk-trace`, `sdk-metrics`, `resources`, `core`, `context-async-hooks`), 0.301.2 for the OTLP/HTTP protobuf exporters and `instrumentation`, `instrumentation-pg` 0.78.0, `instrumentation-ioredis` 0.73.0, `instrumentation-undici` 0.35.1, `import-in-the-middle` 3.6.0, `bullmq-otel` 2.0.1, `@sentry/core` 11.16.0. Locally: Jaeger 2.23.0.

| Finding | Consequence |
| --- | --- |
| OpenTelemetry JS 3 merged `sdk-trace-base` and `sdk-trace-node` into `@opentelemetry/sdk-trace` (one `TracerProvider`; processors take an options object). `@opentelemetry/sdk-node` brings gRPC, Zipkin and Prometheus exporters along | `@sb/telemetry` composes the individual packages; only the OTLP/HTTP protobuf exporters are installed |
| ES modules need a loader hook for instrumentations to patch what they import; Node.js 26 runs `import-in-the-middle`'s hooks synchronously, in-thread (`module.registerHooks`) | The API starts with `node --import ./dist/telemetry.js`, which registers the hook for `pg`, `pg-pool` and `ioredis` only and starts telemetry before the application loads. Next.js loads the storefront's from `instrumentation.ts` |
| Vitest loads the CommonJS ioredis past the import hook (pg, imported by drizzle-orm from `node_modules`, is patched) | The API's integration test asserts PostgreSQL spans; Valkey spans are observed in the real process |
| `instrumentation-nestjs-core` supports NestJS below 12; `@fastify/otel` depends on `@opentelemetry/instrumentation` 0.300 and adds a span per Fastify hook | Neither is used: the request pipeline creates the HTTP server span itself, named by the route template, which `inject` tests can observe |
| BullMQ 6 traces through its `telemetry` option (`bullmq-otel`), including its internal operations: polling for jobs, lock renewal, stalled-job checks | Only producer and consumer spans are kept; internal operations run in a context with tracing suppressed, so neither they nor their Valkey commands start traces. BullMQ's metrics (jobs completed, failed and retried; durations) are enabled |
| A BullMQ worker reports each failed reconnection as an error but not that it is connected again | The worker host opens each worker's Valkey connection itself and logs an outage once and its end once |
| `@sentry/node` 11 depends on `@sentry/bundler-plugins`, which brings `oxc-parser` and the `sentry` CLI (FSL-1.1-Apache-2.0, 20 MB) into production installs; without explicit `dataCollection`, v11 collects user data, cookies and bodies | Error tracking uses `@sentry/core`'s `ServerRuntimeClient` with a `fetch` transport, no automatic instrumentation, and every kind of data collection off |
| drizzle-orm 0.45 writes a failed query's parameters into its error message (`params: …`), pg's `detail` quotes row values, ioredis errors carry their command arguments, and pino uses an error's raw message as `msg` when a line has no message | Errors in log lines and reports are serialized through an allow-list with the parameters cut out (`serializeError`), and the logger's `logMethod` hook supplies the safe message |
| The undici instrumentation's spans include the full URL; Next.js's root span includes `http.target` | The exporter redacts query strings from every span and the parameters of failed queries from error text |
| Next.js removes code from the edge bundle only behind a literal `process.env.NEXT_RUNTIME` check | `instrumentation.ts` tests it inline, with a lint exception |
| Turbopack writes source maps for the server bundle | The storefront image runs Node.js with `--enable-source-maps`, as the API's images do |
| Jaeger 2 is an OpenTelemetry Collector distribution with the OTLP receiver, the Prometheus exporter and tail sampling built in; it stores traces only | The local profile is one Jaeger container: traces to its viewer, metrics to a Prometheus endpoint. The image has `wget` for its health check |
| Jaeger 2.23's undocumented `/api/services` answers 404; `/api/traces/{id}` works | Verify reads traces by identifier |

### 3.12 Findings when the identity core was built (P1-WP1, 2026-11-22)

Added: `nodemailer` 10.6.1 (MIT-0, no dependencies, its own type declarations) and `intl-messageformat` 12.1.5 (BSD-3-Clause; already installed through `use-intl`) as direct dependencies of the API.

| Finding | Consequence |
| --- | --- |
| Node.js 24.7 and later ship Argon2 in `node:crypto` (`crypto.argon2`), running on the libuv thread pool | Passwords are hashed without a native add-on (no `argon2` or `@node-rs/argon2` package, no install scripts). Argon2id with 19 MiB, 3 passes and 1 lane took about 100 ms on the development machine (OWASP's minimum of 2 passes took 67 ms) |
| `use-intl`'s formatter has React as a required peer | The API formats ICU messages from `@sb/i18n` with `intl-messageformat` directly |
| nodemailer 10 ships ES modules and types, accepts an `smtp://` or `smtps://` URL with timeouts as query parameters, and is licensed MIT-0, which the license policy did not list | MIT-0 joins the allowed licenses in `tools/ci/src/policy.ts`; the SMTP adapter bounds connection, greeting and socket at 15 s |
| Fastify 5's TypeScript options do not accept a hop count for `trustProxy`, though Fastify does | `TRUST_PROXY_HOPS` is applied as a trust function that trusts the nearest hops only |
| A BullMQ producer whose Valkey is unreachable keeps the command waiting instead of failing | Account emails are enqueued with a 2-second limit; past it the failure is logged and reported and the request answers as usual, since the person can ask for the email again |
| Windows PowerShell 5.1's `Invoke-WebRequest` drops a `Cookie` header set by hand | Manual checks of the cookie-authenticated routes use `curl.exe` |

### 3.13 Findings when the admin shell was built (P1-WP8, 2026-12-08)

Added: React Hook Form 7.93.0 and `@hookform/resolvers` 7.0.12 (both MIT). The resolvers' validator peers are optional; only `ajv`, already in the workspace, is linked.

| Finding | Consequence |
| --- | --- |
| `@hookform/resolvers` 7 validates with Zod 4 through `zodResolver`, and reports Zod's issue codes (`too_small`, `invalid_format`) as each field's error type | Forms use the contract schemas unchanged. A field's message is looked up by field and code in the catalog, then by code alone, so the API's codes and Zod's share one path. Catalog keys are camelCase, so codes are converted (`too_small` → `tooSmall`) |
| TanStack Query 5.107 deprecates `ensureQueryData` | Route guards call `queryClient.query({ ...options, staleTime: 'static' })` |
| A query's data cannot be `undefined`, but single-use calls such as `verifyEmail` answer 204 | The single-use token query resolves to `true` once the call succeeds |
| TanStack Router's `useBlocker` takes its condition from the latest render, which can still hold unsaved changes when a mutation's success navigates | A navigation after a successful save passes `ignoreBlocker` |
| `Intl.DisplayNames` names retired region codes too (DD as Germany, UK as the United Kingdom) | The country list keeps only codes that `Intl.Locale` does not canonicalize to another |
| Radix Select renders a native `<select>` with every option for forms; with every time zone, component tests in jsdom are slow under the load of a full `pnpm test` | The admin's test timeout is 20 s; the wizard's tests have 60 s |

### 3.14 Findings when the media service was built (P2-WP1, 2026-12-08)

Added to the API: `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` 3.1180.0 (Apache-2.0), `image-size` 2.3.0 (MIT, no dependencies), DOMPurify 3.5.1 (MPL-2.0 or Apache-2.0, no dependencies) and jsdom 31.0.1 (MIT, already the admin's). `@sb/testing` adds the S3 client, to create the test bucket.

| Finding | Consequence |
| --- | --- |
| imgproxy 4.0.24's open-source image cannot write AVIF: asked for it, it answered with JPEG | Delivery URLs ask for WebP explicitly (`f:webp`); AVIF uploads are accepted and read |
| image-size recognizes SVG by a pattern in the first characters, so an HTML page that contains `<svg>` measures as SVG | Inspection also requires the text to be an SVG document (`domain/svg-document.ts`): an optional XML declaration, comments, then the `svg` root; no document type |
| DOMPurify's XML mode (`PARSER_MEDIA_TYPE: 'application/xhtml+xml'`) drops camel-case SVG names such as `viewBox` and `linearGradient` | The sanitizer parses as HTML with the SVG profiles, returns the DOM and serializes the `svg` root with `XMLSerializer`; hooks drop outside links and styles that load anything |
| jsdom ships no type declarations, and `@types/jsdom` brings the browser's DOM types into the whole API | A local declaration of the part used (`apps/api/src/runtime/security/jsdom.d.ts`, shared by the SVG and rich-text sanitizers) |
| The pre-signer can sign `content-length` too | Upload URLs sign both content type and length; storage refuses another size (403), checked against RustFS |
| PostgreSQL checks a row's constraints before `ON CONFLICT` resolves it, so an upsert of a negative change fails a non-negative check | The usage counter's release is a plain `UPDATE`; only the first ready file inserts |
| The RustFS image runs as user 10001 | A tmpfs for its data in tests is mounted with `uid=10001,gid=10001` |

P2-WP2 adds no dependency: the rich-text sanitizer is DOMPurify on jsdom as above.

| Finding | Consequence |
| --- | --- |
| DOMPurify tests every allowed attribute that is not on its URI-safe list against `ALLOWED_URI_REGEXP`, so `colspan="2"` fails a pattern meant for links | The rich-text sanitizer adds `colspan` and `rowspan` to the URI-safe attributes (`ADD_URI_SAFE_ATTR`) |
| Under forced row-level security, PostgreSQL 18 uses no index for `ILIKE` or `@>`: they are not leakproof, so they are never evaluated ahead of the policy. A trigram or GIN index is then read only for its `store_id` | The products list has no such index; search and tag filters read the store's rows through its sort index (data model §1.5) |

### 3.15 Findings when search indexing was built (P2-WP5, 2026-12-09)

Added to the API: `meilisearch` (meilisearch-js) 0.63.0 (MIT, no dependencies), which supports Meilisearch 1.x. `@sb/testing` starts Meilisearch 1.56.2 for the API's integration tests, with a master key of its own.

| Finding | Consequence |
| --- | --- |
| Every write to Meilisearch is a task applied later; the client's `waitTask` resolves when the task ends, failed ones included, and waits 5 s by default | The adapter waits up to 60 s and throws unless the task succeeded, so a sync forgets a change only once the index holds it |
| A search's total stops at the pagination limit (1,000 by default); the documents route counts exactly | The consistency check counts with `getDocuments` filtered by store and `limit: 1` |
| BullMQ's simple deduplication drops a job added while the first runs, which would lose a change committed after a sync read the queue | Sync requests use `deduplication: { keepLastIfActive: true }`: while a sync runs, one more is kept and added when it ends |
| A worker's `concurrency` holds only in its own process | The worker host sets BullMQ's global concurrency (`Queue.setGlobalConcurrency`) of queues that need it (`QUEUE_GLOBAL_CONCURRENCY`; `search-index` 1) and caps its own concurrency there too |
| Meilisearch creates an index on its first document write | A full reindex whose index was dropped would recreate it: the reindex flag is also a lock, and a run that lost it writes and swaps nothing |

### 3.16 Findings when the admin catalog screens were built (P2-WP6, 2026-12-10)

Added to `@sb/ui`: `@tanstack/react-table` 9.3.1 and `@tiptap/core`, `@tiptap/pm`, `@tiptap/react` and `@tiptap/starter-kit` 3.35.2, all MIT, the libraries §3 names for admin tables and rich text. The rich-text editor is exported on its own path (`@sb/ui/rich-text`), so only the screens that edit rich text load Tiptap.

Added to `apps/admin` with the visual editor (P5-WP1): `zustand` 5.1.0 (MIT), the editor state library §3 names, as a vanilla store per open editor (`src/editor/document-store.ts`) read with `useStore`. JSON Patch and its inverses are our own, in `@sb/core`.

| Finding | Consequence |
| --- | --- |
| TanStack Table 9 declares its features: `useTable({ features: tableFeatures({ rowSelectionFeature }), … })`, and column helpers take the features as a type parameter | `DataTable` declares row selection only; its rows are typed `TData extends RowData` |
| Tiptap 3's StarterKit includes Link and Underline, and its trailing-node extension leaves an empty paragraph at the end of every document | The editor configures Link through StarterKit (no `target` or `rel`, which the API's sanitizer drops anyway), keeps what its toolbar offers (paragraphs, headings 2 and 3, bold, italic, lists, links) and turns the rest off: code, code blocks, quotes, rules, underline and strikethrough are allowed by the API but not offered, so a pasted one is not kept. It removes a trailing `<p></p>` from what it reports |
| Tiptap measures the page through `getClientRects`, `getBoundingClientRect` and `elementFromPoint`, which jsdom lacks | The test setups of `@sb/ui` and the admin stub them, alike |

### 3.17 Findings when the theme SDK was built (P3-WP1, 2026-12-10)

Nothing new was added: `@sb/theme-sdk` depends on the catalog's Zod 4.6.7 for the template schema and Vite 8.4.0 for its manifest command, with React 19.3.1 as a peer dependency.

| Finding | Consequence |
| --- | --- |
| React Server Components cannot read React context | The primitives read the request's render context through a getter the runtime registers once (`configureRenderContext`); rendering without one fails with a message that says so |
| Vite 8 loads a TypeScript module with its dependencies through `runnerImport`, which is still experimental | `sb-theme-manifest` imports a theme's entry with it (`configFile: false`), so a theme's build needs no bundler configuration of its own; a test runs the command in a child process against the fixture theme, so a change in Vite shows there |
| Vitest 5's typecheck mode runs `*.test-d.ts` files through `tsc` with the other tests and reports type errors in sources too | The type-level tests of setting inference run in `pnpm test`; `@ts-expect-error` marks what must not compile |
| ESLint 10's `no-restricted-imports` accepts `regex` patterns | `createThemeConfig` allows exactly `@sb/theme-sdk`, `react`, `react-dom` and relative paths with one negative pattern, type imports and re-exports included; dependency-cruiser's rules check the resolved files as before |
| Zod 4 reports unknown keys of a strict object as one `unrecognized_keys` issue | The validator reports one `unknown_key` issue per key, at the key's own JSON Pointer path |

## 4. Developer machine prerequisites

| Tool | Requirement | Purpose |
| --- | --- | --- |
| Node.js | 26 LTS (pinned in `.nvmrc`) | Runtime |
| pnpm | 12.x; pnpm downloads and uses the version in the `packageManager` field itself (Corepack is no longer bundled with Node.js) | Package manager |
| Git | 2.40 or later | Source control; `core.longpaths` enabled on Windows |
| Docker | Docker Desktop with the WSL 2 backend on Windows, or Docker Engine with the Compose plugin | Local PostgreSQL, Valkey, Meilisearch, object storage, Mailpit, imgproxy (`pnpm infra:up`) |
| k6 | Latest | Load tests (only when running them) |

The repository must work on Windows, macOS and Linux: no shell-specific scripts in `package.json`, line endings normalized to LF, and paths built with Node APIs.

## 5. Version and upgrade policy

- **Pinning:** exact versions in the lockfile and in the pnpm catalog, which declares every dependency version once (`catalogMode: strict` in `pnpm-workspace.yaml`).
- **Supply chain:** pnpm installs no version published less than 24 hours ago (`minimumReleaseAge`, its default) and runs no dependency build script that has not been reviewed in `allowBuilds`. Container images follow the same 24-hour rule and are pinned to exact version tags.
- **Routine updates:** automated pull requests, grouped, weekly — patch and minor updates merge when CI is green.
- **Major updates:** planned, one at a time, each with a short note in the pull request on breaking changes; an ADR when the upgrade changes an architectural decision.
- **Security updates:** within the vulnerability response times of NFR-SEC-08.
- **Runtimes:** adopt a new Node.js LTS within three months of it becoming Active LTS; adopt a new PostgreSQL major after its second minor release.
- **New dependencies:** justified in the pull request (need, maintenance health, license, size). Prefer the platform and existing dependencies.

## 6. Rule for implementation sessions

This stack uses very recent major versions. **Before first using a library in a work package, read its current documentation and changelog** rather than relying on remembered APIs or older tutorials. This applies in particular to NestJS 12, Next.js 16 (caching and request-interception APIs), Tailwind CSS 4 (CSS-first configuration), Zod 4, Vite 8, Vitest 5, TanStack Table 9 and Tiptap 3. Record anything surprising in the pull request and, if it affects a decision, in an ADR.

## 7. Alternatives considered

| Area | Chosen | Considered | Why not |
| --- | --- | --- | --- |
| Backend shape | Modular monolith | Microservices from the start | Operational cost and distributed-transaction complexity without a scaling need ([ADR-001](../adr/0001-foundational-decisions.md)) |
| Commerce core | Built in-house | Adopting Medusa, Saleor or Vendure | None is designed for shared-schema multi-tenancy, which is this product's core ([ADR-003](../adr/0001-foundational-decisions.md)) |
| Backend language | TypeScript | Go, Java, C#, Elixir | A second language forfeits shared contracts and theme tooling |
| Backend framework | NestJS | Fastify or Hono alone | Less structure for a large, long-lived codebase |
| Database access | Drizzle | Prisma, Kysely | Prisma gives less control over the advanced SQL this design relies on; Kysely is a sound fallback with hand-written migrations |
| API style | REST + OpenAPI | GraphQL | Simpler caching, tooling and webhook parity; GraphQL can be added later over the same use cases ([ADR-005](../adr/0001-foundational-decisions.md)) |
| Storefront | Next.js rendering React themes | A Liquid-style template language | Far more to build, weaker developer experience ([ADR-006](../adr/0001-foundational-decisions.md)) |
| Admin | Vite single-page app | Next.js | No SEO or server-rendering need; a static app is simpler and forces API completeness |
| Queues | BullMQ on Valkey | Kafka, cloud queues, PostgreSQL-based queues | Sufficient for v1 with the outbox providing durability ([ADR-009](../adr/0001-foundational-decisions.md)) |
| Search | Meilisearch | PostgreSQL full-text only, OpenSearch | Typo tolerance and facets out of the box; OpenSearch is the scale path |
| Identity | In-house on audited primitives | Hosted identity providers, an auth framework | Two realms with per-store shopper accounts, cost at scale, data ownership ([ADR-007](../adr/0001-foundational-decisions.md)) |
| Linting | ESLint + Prettier | Biome | Type-aware rule coverage and boundary plug-ins today; revisit with TypeScript 7 |
