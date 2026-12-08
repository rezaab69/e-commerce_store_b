# @sb/api

The API process (HTTP) and the worker process (jobs): NestJS 12 on Fastify 5, one codebase, two entry points ([system architecture §5–6](../../docs/architecture/01-system-architecture.md#5-containers)).

## Run

`pnpm infra:up` first: the API needs PostgreSQL and Valkey.

| Command | Does |
| --- | --- |
| `pnpm dev` (repository root) or `pnpm --filter @sb/api dev` | Compiles in watch mode and runs both processes; each restarts when its code changes |
| `pnpm --filter @sb/api build` | Compiles `src/` to `dist/` with `tsc` |
| `pnpm --filter @sb/api start` · `start:worker` | Runs the compiled HTTP or worker process |
| `pnpm openapi` (repository root) | Writes `dist/openapi/<surface>.json`, one OpenAPI 3.1 document per surface |
| `pnpm events [command]` (repository root) | The outbox and the queues; lists, retries or discards dead letters ([system architecture §10.3](../../docs/architecture/01-system-architecture.md#103-job-rules)) |

With the defaults the API listens on `http://127.0.0.1:4000`:

| Address | Answers |
| --- | --- |
| `GET /healthz` | Liveness: 200 while the process can answer |
| `GET /readyz` | Readiness: 503 when the database is down or the process is shutting down; Valkey down only degrades it |
| `GET /version` | The version and, when the pipeline sets it, the Git commit |
| `/reference/` | The API reference (Scalar), outside production only |

## Telemetry

Both processes start with the telemetry preload: `node --import ./dist/telemetry.js dist/main.js` (or `dist/worker.js`); the scripts, `pnpm dev` and the images do this. It registers the import hook through which pg and ioredis are instrumented, then starts OpenTelemetry from `@sb/telemetry` ([infrastructure §8](../../docs/architecture/08-infrastructure-and-operations.md#8-observability)). Started without it, a process works but records no spans.

- Traces and metrics are exported when `OTEL_EXPORTER_OTLP_ENDPOINT` is set. Locally: `SB_TELEMETRY=true` in the root `.env` starts the collector and viewer with `pnpm infra:up`, and `OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318` in this app's `.env` sends to it (`pnpm dev` passes no shell variables through Turborepo).
- Unexpected errors go to `ERROR_TRACKING_DSN`; uncaught ones end the process after being logged and reported.
- Jobs continue the trace that enqueued them (`producerQueueOptions` gives a producer's queue its telemetry). The worker reports queue depth and age (the `dead-letter` queue included), a job's final failure, and `sb.outbox.lag`, how long the oldest unpublished event has waited.

## Configuration

`src/env.ts` validates the environment once, at start, and the process refuses to start when it is invalid ([engineering standards §4.2](../../docs/engineering/01-engineering-standards.md#42-rules)). Every variable is described in [`.env.example`](.env.example). In development and test every setting has a default that matches `pnpm infra:up`; to change one, copy `.env.example` to `.env` (git-ignored) or set it in the shell. In staging and production `HOST`, `PLATFORM_DOMAIN`, `DATABASE_URL` and `VALKEY_URL` have no defaults. The worker also needs `SYSTEM_DATABASE_URL` (the `sb_system` role, for partition maintenance) and refuses to start without it; never give it to the HTTP process. If the root `.env` moves PostgreSQL to another port (`SB_POSTGRES_PORT`), set the same port in `DATABASE_URL` here.

## Layout

```text
src/
  main.ts            HTTP entry point
  worker.ts          worker entry point
  telemetry.ts       preload of both entry points: import hook and OpenTelemetry
  env.ts             the validated configuration
  app.module.ts      root module of the HTTP process
  worker.module.ts   root module of the worker process
  modules/           business modules (system architecture §6.1), created with pnpm gen:module
  system/            the worker's system jobs as sb_system (partition maintenance); nothing else may
                     open that data source
  runtime/           what every module relies on, and never imports a module
    http/            Fastify adapter, request pipeline, contract binding, problem details, route check,
                     browser rules, rate limits, idempotency keys, concurrency, cursors
    logging/         pino with the redaction list; NestJS's messages through it
    health/          /healthz, /readyz, /version
    lifecycle/       start-up and graceful shutdown
    database/        the PostgreSQL pool of the runtime role
    valkey/          the Valkey client
    audit/           the audit log: entries, the store's trail, notes, the request's origin
    events/          recordEvent, the outbox relay, subscribers and their delivery, pnpm events
    queue/           job definitions, producer, worker host, schedules, dead letters
    telemetry/       instrumentations, BullMQ's telemetry, queue gauges
```

## How a request is handled

1. Fastify gives the request an identifier (`req_<TypeID>`), returned in `X-Request-Id`; the API never takes one from the client.
2. The request's OpenTelemetry server span starts: it continues the `traceparent` header (W3C Trace Context) or starts a trace, and is named by the route template. The request, trace and span identifiers go into an async-local context that every log line written for the request includes; the store and actor join it once known (`annotateCorrelation`, which the unit of work calls with the store).
3. Before the body is read (`installRequestPolicies` in `runtime/http/http-app.ts`), the response gets the CORS headers of the caller's origin (only the admin's is allowed, with credentials), and the request draws a token from its rate-limit bucket (per session or IP, and per store; `RateLimit-*` headers, 429 with `Retry-After` when empty). A change to the Auth or Admin API without the admin's `Origin` and `X-Requested-With` is refused with 403 (security §6.2–6.3). One `OPTIONS` route answers preflights. Every response gets the security headers.
4. The handler is bound to its contract with `@Endpoint(contract)`. Before it runs, the request is validated against the contract: an invalid path parameter answers 404, a change to a versioned resource without `If-Match` 428, invalid query or body fields 422 with every field listed. The handler receives the parsed input with `@ContractInput()`, `If-Match` as `expectedVersion`.
5. A `POST` of the Admin API with an `Idempotency-Key` claims the key first (`runtime/http/idempotency.ts`): a retry of a request that succeeded gets the stored response with `Idempotent-Replayed: true`, the same key with another payload 409. The response is stored after the handler succeeded — for a route of a store in its unit of work — and the claim released when it failed.
6. The handler's result is serialized through the contract's response schema, so undeclared fields never leave the API, with the `ETag` of a versioned resource. Another declared status is returned with `reply(contract, status, body)`; a stale version with `versionConflict(current)`, which answers 412 with the current state.
7. Expected failures (a `Result` error, unwrapped with `orProblem`) and framework errors become RFC 9457 problem details in `ProblemFilter`; anything else is logged with its stack, recorded on the span, reported to error tracking, and answered as a bare `internal_error`.
8. For a changing route of a store, the interceptor records the audit entry its contract declares in the request's unit of work, after the handler succeeded (security §12).
9. One `http.request` line is logged per request: route template, status, duration and the correlation identifiers. Responses default to `Cache-Control: no-store`. Bodies are JSON only, at most 1 MiB.

At start-up the application checks that every contract in `ROUTE_CONTRACTS` has exactly one handler and every registered route a contract; it refuses to start otherwise.

## Shutdown

On `SIGTERM` or `SIGINT` the HTTP process fails readiness, keeps serving for `SHUTDOWN_DELAY_MS`, then closes: requests in flight finish (their responses carry `Connection: close`), then the connections close. The worker stops taking jobs and waits for the active ones. A process that has not finished after `SHUTDOWN_TIMEOUT_MS` exits with code 1, as does a second signal.

## Modules

`pnpm gen:module <name>` creates a module with its four layers and registers it ([tools/generators](../../tools/generators/README.md)); the name must be in [`module-tiers.json`](module-tiers.json). `pnpm lint` enforces the boundaries:

| Rule | From → to |
| --- | --- |
| Another module only through its `index.ts` | `modules/a/**` → `modules/b/**` other than `modules/b/index.ts` |
| Never a higher tier | A module → a module of a later tier in `module-tiers.json` |
| `domain/` is pure | `domain/` → anything but its own `domain/` and `@sb/core` |
| `application/` uses ports | `application/` → its own `infrastructure/` or `interface/`, or `pg`, `ioredis`, `bullmq`, Fastify, Drizzle |
| Adapters do not know controllers | `infrastructure/` → its own `interface/` |
| The runtime is below the modules | `runtime/` → `modules/` |

## Tests

| Command | Runs |
| --- | --- |
| `pnpm --filter @sb/api test` | Unit tests, including the whole HTTP pipeline with fake connections; 80% coverage floor |
| `pnpm --filter @sb/api test:integration` | `*.int.test.ts` against PostgreSQL and Valkey in containers: readiness with each dependency up and down, the worker processing, rejecting and draining jobs, and the HTTP suites. Every response they receive through `test/contract-check.ts` (`apiFetch`, which the harness's `call` uses) is checked against its route's contract, and their changes carry the admin's `Origin` and `X-Requested-With` (`test/browser.ts`) |
