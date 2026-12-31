# Engineering Standards

> **Status:** Baseline v1.0 · **Date:** 2026-11-15 · **Related:** [Tech stack](../architecture/02-tech-stack.md) · [Testing strategy](02-testing-strategy.md) · [Implementation checklist](../delivery/02-implementation-checklist.md)

How the codebase is organized and how work is done in it. These rules exist so that code written in month twelve looks like code written in month one, whoever — or whatever — wrote it.

## 1. Repository layout

One repository, pnpm workspaces, Turborepo.

```text
.
├─ apps/
│  ├─ api/               NestJS — HTTP entry (main.ts) and worker entry (worker.ts)
│  ├─ admin/             Vite + React — merchant dashboard and visual editor
│  ├─ storefront/        Next.js — multi-tenant storefront, checkout, account
│  ├─ platform-admin/    internal console
│  └─ web/               Next.js — the platform's own site and help center
├─ packages/
│  ├─ contracts/         Zod schemas: API routes, events, permissions, entitlements, settings
│  ├─ core/              Money, identifiers, Result, errors, locale and time helpers — no I/O
│  ├─ pricing/           The totals engine — pure functions
│  ├─ db/                Drizzle schema, SQL migrations, row-level-security helpers, seed, migration lint
│  ├─ api-client/        Typed clients derived from contracts
│  ├─ sdk/               The public TypeScript SDK, generated from the OpenAPI documents
│  ├─ theme-sdk/         Theme and section definition API, primitives, template schema
│  ├─ ui/                Design system for admin, editor and first-party storefront pages
│  ├─ i18n/              Message catalogs and formatting helpers
│  ├─ email/             React Email templates
│  ├─ config/            Shared TypeScript, ESLint and Prettier configuration; environment schema helpers
│  ├─ telemetry/         Server-side observability: OpenTelemetry, error tracking, safe error serialization
│  └─ testing/           Factories, fixtures, container helpers, the isolation-test harness
├─ themes/
│  ├─ base/              Reference theme, with the kit the other first-party themes share
│  ├─ atelier/           First-party theme for a few things with a story
│  ├─ bazaar/            First-party theme for many products
│  └─ boutique/          First-party theme for women's clothing
├─ e2e/                  Playwright journeys across apps
├─ infra/
│  ├─ alerts/            Alert rules with their tests
│  ├─ docker/            Local services
│  └─ terraform/         Infrastructure as code
├─ tools/                Command-line tools and generators
├─ docs/                 This documentation
└─ CLAUDE.md             Standing instructions for AI-assisted sessions
```

Dependency rules, enforced by dependency-cruiser:

- `apps/*` may depend on `packages/*`; packages never depend on apps.
- `packages/core`, `packages/contracts` and `packages/pricing` depend on nothing in the workspace except each other in that order.
- `themes/*` may import only `@sb/theme-sdk` (its main entry, and `/client` for client components; not `/document` or `/runtime`), React and their own files; a first-party theme built on the base theme also `@sb/theme-base/kit` (`sharesBase`): `createThemeConfig` in `@sb/config/eslint` and dependency-cruiser enforce it.
- Inside `apps/api`, a module imports another module only through its `index.ts` ([System architecture §6.3](../architecture/01-system-architecture.md#63-rules-between-modules)).
- Only designated system code may import the system data source.

## 2. Commands

Created in P0 and kept stable. All work on Windows, macOS and Linux — no shell-specific syntax in `package.json`.

| Command | Does |
| --- | --- |
| `pnpm dev` | Run api, worker, admin and storefront with hot reload |
| `pnpm build` · `pnpm typecheck` | Build and type-check everything, with caching |
| `pnpm lint` | ESLint in every package, then formatting (Prettier), dependency rules (dependency-cruiser) and unused code (knip) |
| `pnpm format` | Format every file Prettier handles; Markdown is left to markdownlint |
| `pnpm test` · `pnpm test:integration` · `pnpm test:e2e` | Unit, integration and end-to-end tests |
| `pnpm infra:up` · `infra:down` · `infra:reset` · `infra:logs` · `infra:status` · `infra:bootstrap` | Local backing services: start, wait until healthy and bootstrap; stop; delete their data; follow logs; report health; re-run the idempotent bootstrap |
| `pnpm db:generate` · `db:migrate` · `db:check` · `db:seed` | Migration from schema changes; apply; lint; demo data |
| `pnpm gen:module <name>` | Scaffold a backend module |
| `pnpm gen:address-data` | Regenerate the address formats of `@sb/core/addresses` |
| `pnpm openapi` · `pnpm api:diff [ref]` | Generate OpenAPI documents from contracts; compare them with those of `ref` and fail on a breaking change |
| `pnpm events [status \| dead-letters \| retry <id> \| retry --all \| discard <id>]` | Inspect the outbox and the queues; list, retry or discard dead letters |
| `pnpm load:storefront` · `pnpm load:checkout` · `pnpm alerts:check` | Load baselines with k6; the alert rules, their tests and runbooks with promtool |
| `pnpm coverage:report` · `pnpm check:budgets` | Every package against its coverage floors; bundle budgets of the built front ends |
| `pnpm security:audit` · `security:licenses` · `security:secrets` · `security:code` · `security:workflows` | The security gates of the pipeline: dependency advisories, licenses, secrets in the Git history, static analysis, workflow lint ([delivery pipeline](03-delivery-pipeline.md)) |

## 3. TypeScript conventions

| Topic | Rule |
| --- | --- |
| Compiler | `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride` |
| `any` | Forbidden. Use `unknown` and narrow |
| Non-null assertions and casts | Not in production code, except at verified boundaries with a comment explaining why |
| Enums | Not used. String-literal unions with `as const` objects |
| Exports | Named exports. Default exports only where a framework requires them |
| Modules | ES modules everywhere (`"type": "module"`). Relative imports name the TypeScript file: `import { ok } from './result.ts'` |
| Workspace packages | Library packages export their TypeScript source and have no build step; their consumers compile them. They use only erasable syntax (`erasableSyntaxOnly`), so Node.js can also run them directly. Details in `packages/config/README.md` |
| Naming | `kebab-case` files; `PascalCase` types and components; `camelCase` values; constants in `SCREAMING_SNAKE_CASE` only for true constants |
| Functions | Small and single-purpose; explicit return types on exported functions; no parameter mutation |
| Immutability | `readonly` by default for data crossing a boundary |
| Async | No floating promises (lint error); independent work runs concurrently |
| Time and identifiers | Never call the clock or generate an ID directly in domain code — inject them, so tests are deterministic |
| Money | Only through the `Money` type and `packages/pricing`. A lint rule forbids arithmetic on amount fields elsewhere: an `amount`, or a name ending in `Amount`, as an operand of `+ - * / % **`, of a compound assignment, `++`, `--` or unary minus, or of a `Math` function (`AMOUNT_ARITHMETIC_RESTRICTIONS` in `@sb/config/eslint`; only `@sb/pricing` lifts it, with `computesAmounts`) |
| Comments | Explain *why*, not *what*. No commented-out code; unused code is removed (knip) |
| File size | Around 300 lines is normal; above 600 is a signal to split |

## 4. Backend conventions

### 4.1 Layers and responsibilities

| Layer | Contains | Must not |
| --- | --- | --- |
| `domain/` | Entities, value objects, domain services, events, invariants | Import frameworks, the ORM, or anything doing I/O |
| `application/` | Use cases: one per command or query; the ports the module needs | Know about HTTP or SQL |
| `infrastructure/` | Repositories, provider adapters | Contain business rules |
| `interface/` | Controllers bound to contracts, job processors, event subscribers | Contain business rules; controllers only map input to a use case and its result to a response |

### 4.2 Rules

- **Errors.** Expected failures (validation, not found, conflict, insufficient stock) are returned as typed `Result` values and mapped to problem responses in one place. Exceptions are for the unexpected, and are logged with context.
- **Transactions.** One unit of work per request, opened by the tenant interceptor. Never hold a database transaction open across a network call: the pattern is *prepare in a transaction → call the provider → finalize in a transaction*.
- **Events.** Use cases record domain events in the transaction of their change (`recordEvent`, with a definition from the event contracts), so the outbox holds an event exactly when its change committed. Payloads carry identifiers and a few key fields. Subscribers are named `<module>.<purpose>`, never renamed, and do no network call inside the transaction they are given ([System architecture §10.1](../architecture/01-system-architecture.md#101-transactional-outbox)).
- **Audit.** Every changing Admin API route declares `audit: '<resource>.<past-tense verb>'` in its contract. A handler adds to the entry's summary with `noteAudit({ … })`, never a secret or an email address. A use case outside a store records its own entry in the transaction of its change ([Security §12](../architecture/07-security-and-compliance.md#12-audit-logging)).
- **Jobs.** Idempotent, small payloads, tenant-scoped, bounded in time ([System architecture §10.3](../architecture/01-system-architecture.md#103-job-rules)). A job that runs on a timetable declares `schedule` (cron, UTC) in its definition; a job that must wait for another calls `retryLater`.
- **External calls.** Through a port. Timeout, bounded retry with backoff, circuit breaker. User-supplied URLs only through the hardened fetcher.
- **Logging.** Structured, with an event name and identifiers. Never log secrets, personal data, or request bodies of authentication and payment routes.
- **Configuration.** Read once at start from the validated environment schema; no `process.env` elsewhere.
- **Feature flags** gate unfinished work and are removed when the feature is fully released. **Entitlements** are checked through `EntitlementsService`, never by comparing plan names.

## 5. API workflow

1. Add or change the contract in `packages/contracts` — schemas, permission, errors, idempotency.
2. Bind the handler; implement the use case.
3. Tests: use-case unit tests, an integration test through HTTP, and — automatically — the isolation suite.
4. Regenerate OpenAPI; the contract diff must show no breaking change.

The conventions are in [API design](../architecture/04-api-design.md); its §13 is the review checklist.

## 6. Database workflow

1. Change the Drizzle schema in `packages/db`.
2. `pnpm db:generate` produces a SQL migration. **Review and edit it**: add row-level-security statements, composite foreign keys, concurrent index creation and lock timeouts.
3. `pnpm db:check` runs the migration lint; `pnpm db:migrate` applies it locally.
4. Commit schema and migration together.

Rules:

- Migrations are forward-only and are never edited after merge.
- Every migration is compatible with the previously deployed application version (expand → migrate → contract; see [Infrastructure §6.3](../architecture/08-infrastructure-and-operations.md#63-database-migrations)).
- Backfills run as batched, throttled jobs — not inside migrations.
- Repositories select explicit columns, bound every list, and avoid query-per-row patterns. New list queries are checked with `EXPLAIN` against the large seeded store.

### Checklist for a new tenant table

- [ ] `store_id uuid not null`, and `unique (store_id, id)`
- [ ] Foreign keys to other tenant tables are composite and include `store_id`
- [ ] Row-level security enabled **and forced**, with the standard policy
- [ ] Every index starts with `store_id`
- [ ] Grants for the runtime role; nothing for anyone else
- [ ] Personal-data columns tagged
- [ ] Retention decided and recorded in [Security §9](../architecture/07-security-and-compliance.md#9-data-retention)
- [ ] `version` column if several staff can edit the same row
- [ ] Factory added to `packages/testing`; table added to the [data model](../architecture/03-data-model.md)

## 7. Front-end conventions

### 7.1 Admin

- File-based, type-safe routes. List state (filters, sort, cursor) lives in the URL.
- Server state through TanStack Query hooks over the typed client; query keys always include the store. No direct `fetch`.
- Forms use React Hook Form with the **same Zod schemas** as the API contract; server validation errors map back onto fields.
- Components come from `packages/ui`; a new pattern is added there, not inline in a screen.
- The client never recomputes business values such as totals, tax or availability. It displays what the server returned.
- Each route is code-split and has an error boundary, a loading skeleton and an empty state.
- Optimistic updates only where rolling back is trivial.

### 7.2 Storefront and themes

- Server components by default; a client component only where the browser must handle interaction.
- Public routes never read cookies or headers on the server ([Storefront §7](../architecture/05-storefront-and-theme-engine.md#7-data-rules-for-themes)).
- Themes obey the rules in [Storefront §14](../architecture/05-storefront-and-theme-engine.md#14-rules-every-theme-must-pass).

### 7.3 All user interfaces

- **Strings:** externalized in ICU message catalogs; no concatenation; plurals and genders through message syntax.
- **Layout:** logical CSS properties only; verified in a right-to-left locale.
- **Formatting:** money, numbers and dates through the shared formatters.
- **Accessibility:** semantic elements, labels, focus management, keyboard paths, and an automated check per screen ([UX §10](../product/04-ux-and-information-architecture.md#10-rules-for-every-ui-change)).
- **Styling:** design tokens through Tailwind; no hard-coded colors or spacing.

## 8. Git workflow

| Topic | Rule |
| --- | --- |
| Model | Trunk-based. `main` is always deployable. Short-lived branches, merged within days |
| Branch names | `<type>/p<phase>-wp<n>-<slug>`, for example `feat/p2-wp3-inventory` |
| Commits | Conventional Commits with the module as scope: `feat(catalog): add variant matrix generation` |
| Pull requests | One purpose each; aim for under about 400 changed lines of hand-written code. A work package is usually several pull requests |
| Description | What and why, how it was verified, the checklist items it completes, screenshots for UI |
| Review | At least one approval; code-owner approval for authentication, authorization, payments, pricing, row-level-security helpers and migrations |
| Merge | Squash merge after all checks pass. No direct pushes to `main`. No bypassing hooks or checks. The rulesets that enforce this, and the checks, are in [delivery pipeline §2 and §6](03-delivery-pipeline.md#6-branch-protection) |
| Unfinished work | Merged dark behind a feature flag rather than kept on a long-lived branch |

## 9. Definition of Ready and Definition of Done

**A work package is ready when** its goal, tasks and covered requirements are stated; the specifications it links to are sufficient; its dependencies are complete; and open questions are answered or recorded as assumptions.

**A change is done when:**

- [ ] The behavior is implemented and the work package's **Verify** steps pass
- [ ] Tests are written at the right levels and pass; coverage thresholds hold
- [ ] Lint, type check, module-boundary and migration checks pass
- [ ] Tenant endpoints are covered by the isolation suite; permissions are declared
- [ ] Contracts and generated OpenAPI are up to date
- [ ] New UI is keyboard-accessible, passes the automated accessibility check, uses externalized strings, and is correct in right-to-left
- [ ] New code paths emit logs, metrics and traces that would explain a failure
- [ ] Security implications were considered against the [threat model](../architecture/07-security-and-compliance.md#4-threat-model)
- [ ] Documentation is updated in the same change: specifications if behavior differs, an ADR if a decision changed, the checklist ticked
- [ ] Nothing unfinished is reachable by users without a flag

## 10. Documentation and decisions

- Specifications in `docs/` describe intended behavior and are updated with the code.
- A decision that is costly to reverse is recorded as an ADR **before** implementation ([ADR process](../adr/README.md)).
- Each app and package has a short `README.md`: purpose, how to run, how to test.
- Public behavior is documented through contracts and generated OpenAPI, not hand-written endpoint lists.

## 11. Security rules in code

1. Validate at the boundary; trust nothing from a client, a provider payload, or a merchant.
2. No string-built SQL. No dynamic field names from input without an allow-list.
3. Sanitize rich text on write; render it only through the audited component.
4. Outbound requests to user-supplied addresses only through the hardened fetcher.
5. Secrets only from configuration; never in code, logs, error messages or client bundles.
6. A data-plane repository cannot be created without a tenant context — do not work around it.
7. Adding a dependency requires a stated need, a maintenance check and a license check.

## 12. Rules for AI-assisted implementation

The project is implemented one work package at a time, largely in AI-assisted sessions. The same standards apply, plus:

1. **The checklist is the plan of record.** Work on one work package; do not start later scope early.
2. **Read before writing.** Open the specification sections the work package links to. Do not re-decide what an ADR already decided; if a decision looks wrong, propose a new ADR first.
3. **Check current documentation** for any library before first use — this stack uses very recent major versions ([Tech stack §6](../architecture/02-tech-stack.md#6-rule-for-implementation-sessions)).
4. **Tests first for domain logic.** Never weaken or delete a test to make it pass; fix the code, or correct the test and say why.
5. **Verify for real.** Run the Verify steps and report the actual output. A check that was not run is reported as not run.
6. **Stay in scope.** Record discovered follow-ups in the checklist instead of expanding the change.
7. **Update the documents in the same change**, including ticking the checklist and the progress table.
8. **Ask before irreversible or outward-facing actions** — pushing, deploying, deleting data, calling paid services.
