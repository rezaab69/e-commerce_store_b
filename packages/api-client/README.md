# @sb/api-client

The typed API client of the first-party front ends ([tech stack §3.2](../../docs/architecture/02-tech-stack.md)). Its methods and their types come from the route contracts of `@sb/contracts` at compile time: there is no generated code that could drift from the API.

```ts
import { createApiClient } from '@sb/api-client';
import { SYSTEM_ROUTES } from '@sb/contracts';

const api = createApiClient(SYSTEM_ROUTES, { baseUrl: '/api' });
const { version } = await api.getVersion();
```

- **One method per route**, named after its `operationId`. A call takes `{ params, query, body }`, exactly the parts its contract declares, in their input types; a route that declares none takes no argument. The second argument passes an `AbortSignal`, as TanStack Query provides.
- **Headers of the conventions** (API design §4 and §6.2): a change to the Auth or Admin API sends `X-Requested-With`, which the API requires against request forgery. A `POST` of the Admin API takes `idempotencyKey` (required where the contract says so) and sends it as `Idempotency-Key`; reuse the key to retry. A change to a versioned resource requires `expectedVersion`, the `version` it read, sent as `If-Match`.
- **Cross-origin**: `credentials: 'include'` in the options sends the session cookie to an API on another origin, as the deployed admin calling `api.<domain>` needs.
- **Success** resolves to the body of the route's success status, parsed by its schema. Fields the contract does not declare are dropped.
- **Anything else** rejects with an `ApiError`:
  - `kind: 'status'`: another status than the success status, with `problem` (the RFC 9457 problem details, when valid) and `requestId`; on a `version_conflict` (412), `current` holds the resource as it is now;
  - `kind: 'network'`: no response arrived;
  - `kind: 'contract'`: the success body does not match its contract.

  An aborted call rejects with the abort error itself, so that cancellation is not reported as a failure.
- **Only the routes passed in** become methods, so a front end lists the routes it calls and the bundle carries only their schemas.

`pnpm --filter @sb/api-client test` runs the tests, including type tests, with a 90% coverage floor.
