# @sb/storefront

The multi-tenant storefront: Next.js 16 with the App Router ([storefront & theme engine](../../docs/architecture/05-storefront-and-theme-engine.md), [engineering standards §7.2](../../docs/engineering/01-engineering-standards.md)).

| Command | Does |
| --- | --- |
| `pnpm dev` (root) or `pnpm --filter @sb/storefront dev` | Development server on port 3000; stores at `http://<handle>.stores.localhost:3000` |
| `pnpm --filter @sb/storefront build` · `start` | Production build and server |
| `pnpm --filter @sb/storefront typecheck` | `next typegen`, then `tsc` |
| `pnpm --filter @sb/storefront test` | Unit tests of store resolution and configuration (90% coverage floor) |

## Request flow (P0)

1. `src/proxy.ts` runs before every route except `/healthz`, `/healthz/api` and Next.js's own assets. It reads the `Host` header and resolves the store (`src/stores/host.ts`): it normalizes the host (lowercase, no port, no trailing dot), recognizes `<handle>.<STORES_DOMAIN>`, and treats any other hostname as a possible custom domain.
2. The lookup is a stub that knows no store until P3.4.1 replaces it with the cached host map. Every request is therefore rewritten to the platform 404, `src/app/not-found.tsx`, which answers with status 404 and reads no cookie or header.
3. `GET /healthz` answers `{ "status": "ok" }` on any host and checks no dependency; the load balancer uses it.
4. `GET /healthz/api` asks the API's readiness through the typed client (`src/api.ts`) and answers 200 `{ "status": "ok" }`, or 503 with the reason (`status`, `network`, `contract`, `timeout`). It is for deploy smoke tests and diagnosis, never for the load balancer: an API outage must not take storefront instances out of service (system architecture §15).

## Telemetry

`src/instrumentation.ts` starts OpenTelemetry in the Node.js runtime (`src/instrumentation.node.ts`, from `@sb/telemetry`). Next.js then traces every request, and the undici instrumentation carries the trace into calls to the API, so a storefront request and what it causes in the API and the database form one trace. Errors Next.js reports (`onRequestError`) go to `ERROR_TRACKING_DSN`. Export starts when `OTEL_EXPORTER_OTLP_ENDPOINT` is set; see `.env.example`.

**The server is started without `--hostname`** (or, in a container, with `0.0.0.0`), so it listens on every interface, unlike the local services, which hold data and listen on 127.0.0.1 only. Next.js 16.4 keeps a proxy rewrite inside the server only when the rewrite's origin equals the hostname the server was started with, and the proxy sees `localhost`. Started with `127.0.0.1`, every rewrite becomes an outbound request that fails with status 500; with `localhost`, Node.js may bind only the IPv6 loopback, which some machines refuse. Both were tried and failed on Windows 10. The end-to-end test of the unknown host catches a regression.

The platform's own pages take their text from `@sb/i18n` through `createTranslator`. Store pages arrive in P3 with the store's language and next-intl.

## Settings

`src/env.ts` validates them at start (`src/instrumentation.ts` loads it), and the server refuses to start when one is invalid. See `.env.example`: development needs none, while staging and production must set `STORES_DOMAIN` and `API_URL`.
