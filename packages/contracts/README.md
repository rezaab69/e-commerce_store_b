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

Schemas that appear in several places get a name with `.meta({ id: 'Product' })`; the OpenAPI documents then reference one component instead of repeating it. Query parameters arrive as strings, so number and boolean fields use `z.coerce` or `z.stringbool()`. Schemas must be representable in JSON: `z.date()` and transforms fail the OpenAPI build.

## What is here

| Module | Provides |
| --- | --- |
| `route.ts` | `defineRoute`; the inferred types `RouteInput`, `RouteReplyBody` (what a handler returns) and `RouteResponseBody` (what a client receives) |
| `request.ts` | `parseRouteInput` (an invalid path parameter is `not_found`, invalid query and body fields are `validation_error`, listed by path) and `serializeResponse` (drops undeclared fields; a mismatch is a defect) |
| `problem.ts` | The `Problem` schema (RFC 9457), the status and title of every error code, `toProblem` |
| `surfaces.ts` | The surfaces of API design §1 and their base paths |
| `system.ts` | `GET /healthz`, `GET /readyz`, `GET /version` |
| `routes.ts` | `ROUTE_CONTRACTS`, every route of every surface |
| `openapi.ts` | `buildOpenApiDocument(s)`: OpenAPI 3.1, one document per surface |

## Commands

| Command | Does |
| --- | --- |
| `pnpm --filter @sb/contracts test` | Unit tests, with a 90% coverage floor (testing strategy §4) |
| `pnpm --filter @sb/contracts typecheck` | Type-checks, including the type-level tests of the inferred types |
| `pnpm --filter @sb/contracts lint` | ESLint with type-aware rules |
| `pnpm openapi` | Writes the OpenAPI documents to `apps/api/dist/openapi/` |
