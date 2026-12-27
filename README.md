# StoreBuilder

A multi-tenant platform for building and running professional online stores: merchants choose a theme, customize it visually, add products, connect payments and shipping, attach a domain, and sell. "StoreBuilder" is a working title.

**Status:** Phase 0 in progress. Work packages P0-WP1 (repository and tooling), P0-WP2 (local infrastructure), P0-WP3 (API skeleton), P0-WP4 (database foundation), P0-WP5 (front-end skeletons) and P0-WP6 (continuous integration and quality gates) are complete (2026-11-21). Next step: work package **P0-WP7**.

## Documentation

Everything about the product, its design and its delivery plan is in [`docs/`](docs/README.md).

| Start with | To learn |
| --- | --- |
| [Product vision & scope](docs/product/01-product-vision-and-scope.md) | What is being built, for whom, and what is out of scope |
| [System architecture](docs/architecture/01-system-architecture.md) | How the system is structured |
| [Tech stack](docs/architecture/02-tech-stack.md) | Which technologies, which versions, and why |
| [Roadmap](docs/delivery/01-roadmap.md) | Phases, milestones and gates |
| [Implementation checklist](docs/delivery/02-implementation-checklist.md) | **What to build next**, task by task |
| [Decision records](docs/adr/README.md) | Why the design is the way it is |

## How this project is built

One work package at a time, in the order of the [implementation checklist](docs/delivery/02-implementation-checklist.md). Each work package has a goal, tasks, the specifications to read first, and a verification step. Code follows the documents; when they disagree, one of them is fixed in the same change.

## Getting started

### Prerequisites

| Tool | Version | Notes |
| --- | --- | --- |
| Node.js | 26 LTS (see `.nvmrc`) | — |
| pnpm | 12 | Switches itself to the exact version in the `packageManager` field of `package.json`; Corepack is not needed |
| Git | 2.40 or later | On Windows, enable `core.longpaths` |
| Docker | Docker Desktop with the WSL 2 backend (Windows), Docker Desktop (macOS), or Docker Engine with the Compose plugin (Linux) | Runs the local services; the first start downloads about 2 GB of images |

```bash
pnpm install            # dependencies and Git hooks
pnpm lint               # ESLint, formatting, dependency rules, unused code
pnpm typecheck
pnpm test               # unit tests
pnpm infra:up           # local services: start, wait until healthy, bootstrap
pnpm db:migrate         # apply the database migrations
pnpm test:integration   # tests against PostgreSQL, Valkey, object storage and imgproxy containers (needs Docker)
pnpm dev                # the API, the worker, the admin and the storefront, reloaded on change
pnpm --filter @sb/e2e install-browsers   # once: Chromium for the end-to-end tests
pnpm test:e2e           # end-to-end smoke tests with accessibility checks
```

### Continuous integration

Every pull request runs the checks of [`.github/workflows/`](.github/workflows/): lint and type checks, unit tests with coverage floors, integration and end-to-end tests, the build with its bundle budget and API contract diff, the container images, and the security scans. Each check has a local command, listed with the policies, the exceptions process and the branch protection in [delivery pipeline](docs/engineering/03-delivery-pipeline.md). The most useful ones before pushing:

```bash
pnpm coverage:report    # after pnpm test: every package against its coverage floors
pnpm check:budgets      # after pnpm build: the admin's initial JavaScript against 300 kB gzip
pnpm security:audit     # known vulnerabilities in the dependencies
pnpm security:licenses  # dependency licenses against the policy
pnpm security:secrets   # secrets anywhere in the Git history (Docker)
pnpm api:diff           # breaking API changes against origin/main (Docker)
```

### The front ends

| App | Address in `pnpm dev` | Notes |
| --- | --- | --- |
| Admin | `http://localhost:5173` | Calls the API at `/api`, which its server forwards to `http://127.0.0.1:4000`. In English and Persian. In development, the header has a switch that also has the pseudo-locales `en-XA` (longer text) and `ar-XB` (right to left). See [`apps/admin/README.md`](apps/admin/README.md) |
| Platform console | `http://localhost:5174` | For platform staff: an account with an authenticator app and a role from `pnpm platform staff grant <email> admin`. See [`apps/platform-admin/README.md`](apps/platform-admin/README.md) |
| The platform's site | `http://localhost:3001` | The offer, prices, themes and the help center, in English and Persian. See [`apps/web/README.md`](apps/web/README.md) |
| Storefront | `http://<handle>.stores.localhost:3000` | Any subdomain of `localhost` reaches this machine in current browsers. No store exists yet, so every store address shows "This store does not exist". See [`apps/storefront/README.md`](apps/storefront/README.md) |

Shared front-end code: [`@sb/ui`](packages/ui/README.md) (design tokens and components), [`@sb/i18n`](packages/i18n/README.md) (message catalogs and formatters) and [`@sb/api-client`](packages/api-client/README.md) (the typed client).

### The API

`pnpm dev` runs the API at `http://127.0.0.1:4000` and the worker beside it. `GET /healthz`, `GET /readyz` and `GET /version` answer at once; the API reference is at `http://127.0.0.1:4000/reference/`. `pnpm openapi` writes the OpenAPI documents to `apps/api/dist/openapi/`, and `pnpm gen:module <name>` scaffolds a backend module. The API's settings, layout and request pipeline are described in [`apps/api/README.md`](apps/api/README.md).

### Local services

Applications run on the host; the services they use run in Docker. `pnpm infra:up` starts them, waits until every one reports healthy, runs the bootstrap, and prints a status table. Every port listens on 127.0.0.1 only, and every credential exists only in the local containers.

| Service | Address | Access |
| --- | --- | --- |
| PostgreSQL 18 | `localhost:5432`, database `storebuilder` | Roles `sb_migrator`, `sb_runtime` and `sb_system`; superuser `postgres` |
| Valkey 9 | `localhost:6379` | No password |
| Meilisearch | `http://localhost:7700` | The bootstrap prints the applications' API key |
| Object storage (RustFS, S3-compatible) | API `http://localhost:9000`, console `http://localhost:9001` | Bucket `storebuilder-media`; path-style addressing |
| imgproxy | `http://localhost:8080` | Signed URLs only |
| Mailpit | Inbox `http://localhost:8025`, SMTP `localhost:1025` | Any SMTP credentials are accepted |
| Telemetry (optional, Jaeger 2) | Trace viewer `http://localhost:16686`, OTLP `http://localhost:4318`, metrics `http://localhost:8889/metrics` | Started only with `SB_TELEMETRY=true`; keeps traces and metrics in memory |

Passwords and keys are in [`.env.example`](.env.example).

**Seeing traces.** Set `SB_TELEMETRY=true` in `.env` and run `pnpm infra:up`. Then set `OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318` in `apps/api/.env` and `apps/storefront/.env` (`pnpm dev` passes no shell variables to the apps) and start `pnpm dev`. A request to `http://lamps.stores.localhost:3000/healthz/api` then appears in the viewer as one trace from the storefront through the API to PostgreSQL and Valkey. Without the endpoint the apps export nothing, but log lines still carry trace identifiers.

| Command | Does |
| --- | --- |
| `pnpm infra:up` | Starts the services, waits until each is healthy, runs the bootstrap, reports the status |
| `pnpm infra:status` | Reports the state, health and address of every service |
| `pnpm infra:logs` | Follows the logs; name services to narrow it: `pnpm infra:logs postgres` |
| `pnpm infra:bootstrap` | Runs the bootstrap again; it is safe to run any number of times |
| `pnpm infra:down` | Stops the services; their data stays in Docker volumes |
| `pnpm infra:reset` | Deletes the data of every service, then starts again as `infra:up` does |

The bootstrap creates the three database roles with the privileges of [data model §1.1](docs/architecture/03-data-model.md#11-schemas-and-roles), the `platform` and `tenant` schemas, the `citext`, `pg_trgm` and `btree_gin` extensions, the media bucket with the CORS rule that browser uploads need, and the Meilisearch API key of the applications.

**Settings.** Every setting has a working default, listed in [`.env.example`](.env.example). To change one, typically a port that is already taken, copy `.env.example` to `.env` and edit it there, or set the variable in the shell, which takes precedence. An invalid setting stops the command with a message naming each problem.

### Troubleshooting

| Symptom | Fix |
| --- | --- |
| `Docker is not running` | Start Docker Desktop, or the Docker service on Linux, and wait until the engine is running |
| A port is already in use: `address already in use`, or on Windows `ports are not available ... forbidden by its access permissions` | Another program holds the port, often a PostgreSQL installed on the machine. Choose another port in `.env`, for example `SB_POSTGRES_PORT=15432`, and the same port in the API's `DATABASE_URL` (`apps/api/.env`, see `apps/api/.env.example`). On Windows, `netsh interface ipv4 show excludedportrange protocol=tcp` lists the ports the system reserves, which fail the same way |
| `/readyz` answers 503 with `database` down | PostgreSQL is not running (`pnpm infra:up`), or the API's `DATABASE_URL` points at another port than `SB_POSTGRES_PORT` |
| `Invalid environment configuration` | The message names each variable and what is wrong with it; fix it in `.env` or in the shell |
| A service stays `starting` or `unhealthy` | `pnpm infra:logs <service>` shows why |
| Image downloads fail with `EOF` or time out | A network problem between Docker and the registry: run `pnpm infra:up` again; downloaded layers are kept |
| The local data is in a bad state | `pnpm infra:reset` deletes every local volume and starts fresh |
| `docker compose` run directly stops with `use the pnpm infra commands` | Expected: the `pnpm infra:*` commands supply the settings |
