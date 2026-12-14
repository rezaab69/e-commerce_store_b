# @sb/contracts

The public contracts of the API. Every route is defined here once, as a plain object; the API binds one handler to it and validates requests and responses against it, first-party clients take their types from it, and the OpenAPI documents are generated from it ([API design §3 and §12](../../docs/architecture/04-api-design.md#3-contracts), [tech stack §3.2](../../docs/architecture/02-tech-stack.md#32-the-contract-layer-is-in-house)). It depends only on `@sb/core` and Zod, and performs no I/O.

## Define a route

```ts
import { z } from 'zod';
import { defineRoute } from './route.ts';
import { Problem } from './problem.ts';

export const getProduct = defineRoute({
  operationId: 'getProduct',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/stores/{storeId}/products/{productId}',
  summary: 'Get a product',
  params: z.object({ storeId: StoreId, productId: ProductId }),
  query: z.object({ expand: z.string().optional() }),
  responses: { 200: Product, 404: Problem },
});
```

Then add the route to `ROUTE_CONTRACTS` in `routes.ts`. The API refuses to start, and its tests fail, while a contract has no handler or a handler has no contract.

`defineRoute` checks the definition when the module loads and throws an `InvariantError` when it is inconsistent:

| Rule | Why |
| --- | --- |
| `operationId` is camelCase and unique | It names the OpenAPI operation and the typed client's method |
| The path is lowercase, with `{camelCase}` placeholders, inside its surface's base path | One path style; a typo cannot move a route to another surface |
| `params` has exactly one property per placeholder | Every path segment is validated |
| Exactly one success (2xx) response; `null` (no body) only for 202 and 204 | Handlers have one default status; 204 never has a body |
| No body on `GET` and `DELETE` | API design §2 |
| An Admin API route that is not `GET` declares `audit: '<resource>.<past-tense verb>'`; no other route declares one | Every change is audited (security §12) |
| `idempotency: 'required'` only on a `POST` of the Admin or Storefront API | Those `POST`s take an `Idempotency-Key`, optional unless required (API design §6.2); the Auth API's responses set cookies and are never replayed |
| A `versioned: true` route answers a body with `version` (or none); its `PATCH`, `PUT` or `DELETE` declares `412: versionConflictOf(Resource)` | The `ETag` comes from `version`; a stale `If-Match` answers the current state (API design §6.2) |
| A Storefront API route declares `401`, `403` and `404`; only its `GET` routes may be `cacheable: true` | The store comes from the credential; a cacheable answer has an `ETag`, cache tags and a `304` (API design §10.3) |

Schemas that appear in several places get a name with `.meta({ id: 'Product' })`; the OpenAPI documents then reference one component instead of repeating it. Query parameters arrive as strings, so number and boolean fields use `z.coerce` or `z.stringbool()`. Schemas must be representable in JSON: `z.date()` fails the OpenAPI build, and so does a transform in a response schema (requests are documented in their input form, so a query parameter may transform).

### Lists

A list route builds its query from the helpers of `list.ts` and answers `listOf(Item)`, the `{ data, page: { nextCursor, hasMore } }` envelope (API design §6.1):

```ts
query: z.object({
  ...pageQuery, // limit (25, at most 100) and cursor
  sort: sortParam(['updatedAt', 'title'], '-updatedAt'), // the handler gets { field, direction }
  expand: expandParam(['variants', 'media']), // `expand=variants,media` → ['variants', 'media']
  ...rangeFilter('createdAt', z.iso.datetime()), // createdAt[gte], [gt], [lte], [lt]; read with rangeOf
  q: searchParam,
}),
responses: { 200: listOf(Product), 401: Problem, 403: Problem, 404: Problem, 422: Problem },
```

The API's `runtime/http/pagination.ts` encodes and checks the cursors, and `runtime/database/keyset.ts` writes the keyset condition.

## What is here

| Module | Provides |
| --- | --- |
| `route.ts` | `defineRoute`; the inferred types `RouteInput`, `RouteReplyBody` (what a handler returns) and `RouteResponseBody` (what a client receives); `idempotencyOf`, `requiresIfMatch`, `isForgeryProtected`, `isRateLimited`, and `pipelineStatusesOf`, the problems the request pipeline may answer on any route |
| `request.ts` | `parseRouteInput` (an invalid path parameter is `not_found`; a versioned change without `If-Match` is `precondition_required`; invalid query and body fields are `validation_error`, listed by path; the NUL character in an address is invalid) and `serializeResponse` (drops undeclared fields; a mismatch is a defect) |
| `problem.ts` | The `Problem` schema (RFC 9457), the status and title of every error code, `toProblem`, `versionConflictOf` |
| `list.ts` | The list helpers above and `PageInfo` |
| `headers.ts` | The header names of the conventions (`X-Requested-With`, `Idempotency-Key`, `If-Match`, `ETag`, `RateLimit-*`), `etagOf` and `parseIfMatch` |
| `cache-tags.ts` | `cacheTags`: the names of the cache tags (storefront §8) |
| `signed-token.ts` | `@sb/contracts/signed-token`, for Node.js only: signed tokens between the platform's processes and their key rings (security §5.3) |
| `contract-check.ts` | `findRouteContract` and `checkResponse`: whether a response matches its route's contract, for the contract tests |
| `surfaces.ts` | The surfaces of API design §1 and their base paths |
| `system.ts` | `GET /healthz`, `GET /readyz`, `GET /version` |
| `routes.ts` | `ROUTE_CONTRACTS`, every route of every surface |
| `openapi.ts` | `buildOpenApiDocument(s)`: OpenAPI 3.1, one document per surface (with `x-permission` and `x-audit`, the `Idempotency-Key` and `If-Match` headers, the `ETag`, and the pipeline's problems) |
| `events/` | `defineEvent`, `eventEnvelopeSchema` and `EVENT_CATALOG`: the versioned domain events and their envelope (API design §11) |

## Commands

| Command | Does |
| --- | --- |
| `pnpm --filter @sb/contracts test` | Unit tests, with a 90% coverage floor (testing strategy §4) |
| `pnpm --filter @sb/contracts typecheck` | Type-checks, including the type-level tests of the inferred types |
| `pnpm --filter @sb/contracts lint` | ESLint with type-aware rules |
| `pnpm openapi` | Writes the OpenAPI documents to `apps/api/dist/openapi/` |
