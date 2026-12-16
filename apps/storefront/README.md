# @sb/storefront

The multi-tenant storefront: Next.js 16 with the App Router ([storefront & theme engine](../../docs/architecture/05-storefront-and-theme-engine.md), [engineering standards §7.2](../../docs/engineering/01-engineering-standards.md)).

| Command | Does |
| --- | --- |
| `pnpm dev` (root) or `pnpm --filter @sb/storefront dev` | Development server on port 3000; stores at `http://<handle>.stores.localhost:3000` |
| `pnpm --filter @sb/storefront build` · `start` | Production build and server |
| `pnpm --filter @sb/storefront typecheck` | `next typegen`, then `tsc` |
| `pnpm --filter @sb/storefront test` | Unit tests of routing, the host map, the data client, the renderer and configuration (90% coverage floor) |

## Request flow (P3-WP4)

1. **The proxy** (`src/proxy.ts`) runs before every route except `/healthz`, `/healthz/api` and Next.js's own assets. It normalizes the `Host` header and asks the host map (`src/stores/host.ts`) for the store. The map caches answers for 30 seconds and unknown hosts for 10. Concurrent lookups of one host share a single request to the API (`GET /storefront/v1/store`, signed for the host). When the API fails, the map serves a known store for up to 5 more minutes. `decideRoute` (`src/stores/routing.ts`) then picks one of these answers:
   - **A platform page** (`src/platform-page.ts`): a complete HTML document the proxy answers itself, in the store's language when known, with `noindex` and `no-store`. An unknown host or `STORES_DOMAIN` itself gets 404. A suspended store gets 503 and a closed one 410. A store without a theme ("opening soon") gets 503, and so does an API that does not answer.
   - **A 308 redirect** to the store's primary domain, keeping the path and the query.
   - **A rewrite** to `/live/{storeId}/…`, or, with a `preview` parameter, to `/draft/{storeId}/{token}/…`. Each tree has its own root layout, so `<html lang dir>` follows the store. The pages learn the store from the path: they read no cookie or header (P3.4.7, `src/public-routes.test.ts`).
2. **The route table** (`src/render/routes.ts`) maps the path to a template key and the resource it names (UX §8). `src/render/page-data.ts` reads the store, the theme and the template through the Storefront API. It upgrades and validates the template's document, then resolves image settings from the images the API answered with, and link settings to handles shoppers can see.
3. **The renderer** (`src/render/sections.tsx`) starts every section's loader at once: each gets 2 seconds, and a failed or timed-out loader renders the section's empty state. Each section renders inside its own `Suspense` and error boundary. A section that fails shows nothing to shoppers and a placeholder in draft mode, and the rest of the page is unaffected. The layout renders the `group.header` and `group.footer` templates around the page. Global settings become custom properties on `<html>`: `--sb-<kebab-case key>` (`src/render/css-variables.ts`).
4. **Data** (`src/data/store-api.ts`): the typed client of the Storefront API's contracts. Every request carries a service token signed with `STOREFRONT_SERVICE_KEYS` and naming the store. Published reads go through an in-process HTTP cache (`src/data/http-cache.ts`) that follows the API's `Cache-Control` and revalidates with `If-None-Match`. Drafts are never cached. P3-WP9 replaces it with the shared cache and tag invalidation.
5. **Draft mode** (P3.4.6): the API checks the preview token on every read and answers drafts `no-store`. The proxy marks draft pages `private, no-store` and `noindex, nofollow`, with `frame-ancestors` limited to `ADMIN_URL` and no referrer. A token the API refuses gets the "preview has expired" page. Live pages refuse framing.
6. **A page that does not exist** answers 404 and renders the theme's `404` template inside the store's layout (`not-found.tsx` in each tree). Next.js 16 server-renders an error shell for a page-thrown `notFound()` and draws the 404 page on the client from the same response. So without JavaScript, a 404 page is empty, apart from its status and `noindex`.
7. **Collection and search pages** (P3-WP7): loaders get every value of each query parameter (`query`). Live pages' metadata (`src/render/indexing.ts`) marks a filtered, sorted or later page of a collection `noindex, follow` with the collection as its canonical URL, and search pages `noindex, follow`.
8. **Predictive search**: `/search/suggest?q=&limit=` on the store's host (`src/app/*/search/suggest/route.ts`, `src/render/suggest.ts`) asks the Storefront API and answers suggestions ready to show: store paths, prices formatted in the store's locale, a thumbnail and an announcement. The live store's are `private, max-age=30`; a preview's carry the token in their links and are `no-store`; `503` while search is unavailable.
9. `GET /healthz` answers `{ "status": "ok" }` on any host and checks no dependency; the load balancer uses it.
10. `GET /healthz/api` asks the API's readiness through the typed client (`src/api.ts`). It answers 200 `{ "status": "ok" }`, or 503 with the reason (`status`, `network`, `contract`, `timeout`). It is for deploy smoke tests and diagnosis, never for the load balancer: an API outage must not take storefront instances out of service (system architecture §15).

Themes are code: `src/render/themes.ts` lists the themes this build ships (`themes/base`) and loads each one only when a store using it is rendered. Server logs are JSON lines on standard error (`src/log.ts`), for example `section.render_failed`, `section.loader_timed_out`, `template.invalid` and `store.lookup_failed`.

## Theme playground (P3.5.7)

`http://stores.localhost:3000/playground/<theme>/<locale>/<style>` renders every section of a theme with each of its presets, and `…/templates/<key>` one of its default templates, such as `/playground/base/ar-XB/midnight/templates/product`. Both use the renderer of store pages (`src/playground/playground.tsx`) over the SDK's sample store, so they need neither the API nor a store. `<style>` is `default` or a style preset's name (`midnight`), and `?data=empty` renders sections as when their data is missing. It answers only in development and test, only on `STORES_DOMAIN` itself, never on a store's host: the proxy and the page both check `PLAYGROUND_ENABLED` (`src/env.ts`). Answers carry `noindex` and `no-store`. The theme's accessibility checks and visual baselines run on it (`e2e/tests/theme.spec.ts`, `e2e/visual/`).

## Telemetry

`src/instrumentation.ts` starts OpenTelemetry in the Node.js runtime (`src/instrumentation.node.ts`, from `@sb/telemetry`). Next.js then traces every request, and the undici instrumentation carries the trace into calls to the API, so a storefront request and what it causes in the API and the database form one trace. Errors Next.js reports (`onRequestError`) go to `ERROR_TRACKING_DSN`. Export starts when `OTEL_EXPORTER_OTLP_ENDPOINT` is set; see `.env.example`.

**The server is started without `--hostname`** (or, in a container, with `0.0.0.0`), so it listens on every interface, unlike the local services, which hold data and listen on 127.0.0.1 only. Next.js 16.4 keeps a proxy rewrite inside the server only when the rewrite's origin equals the hostname the server was started with, and the proxy sees `localhost`. Started with `127.0.0.1`, every rewrite becomes an outbound request that fails with status 500; with `localhost`, Node.js may bind only the IPv6 loopback, which some machines refuse. Both were tried and failed on Windows 10. The end-to-end test of the unknown host catches a regression.

The platform's pages and the renderer's own text (preview placeholders, price labels) come from `@sb/i18n` through `createTranslator`, in the store's language when the platform has it and in English otherwise. Themes bring their own text: `src/render/theme-text.ts` formats a theme's catalog of the store's language, or its default one, in the store's locale and time zone, and pseudo-localizes it for `en-XA` and `ar-XB`. The layout puts the theme's stylesheet in the head (`ThemeStyles` in `src/render/store-page.tsx`).

## Settings

`src/env.ts` validates them at start (`src/instrumentation.ts` loads it), and the server refuses to start when one is invalid. See `.env.example`: development needs none, while staging and production must set `STORES_DOMAIN`, `API_URL`, `STOREFRONT_SERVICE_KEYS` (the API's key ring of the same name) and `ADMIN_URL`. `STORES_SCHEME` and `STORES_PORT` say how shoppers reach stores, for canonical URLs: `http` and 3000 in development and test, `https` and no port otherwise.
