# @sb/api-client

The typed API client of the first-party front ends ([tech stack §3.2](../../docs/architecture/02-tech-stack.md)). Its methods and their types come from the route contracts of `@sb/contracts` at compile time: there is no generated code that could drift from the API.

```ts
import { createApiClient } from '@sb/api-client';
import { SYSTEM_ROUTES } from '@sb/contracts';

const api = createApiClient(SYSTEM_ROUTES, { baseUrl: '/api' });
const { version } = await api.getVersion();
```

- **One method per route**, named after its `operationId`. A call takes `{ params, query, body }`, exactly the parts its contract declares, in their input types; a route that declares none takes no argument. The second argument passes an `AbortSignal`, as TanStack Query provides.
- **Success** resolves to the body of the route's success status, parsed by its schema. Fields the contract does not declare are dropped.
- **Anything else** rejects with an `ApiError`:
  - `kind: 'status'`: another status than the success status, with `problem` (the RFC 9457 problem details, when valid) and `requestId`;
  - `kind: 'network'`: no response arrived;
  - `kind: 'contract'`: the success body does not match its contract.

  An aborted call rejects with the abort error itself, so that cancellation is not reported as a failure.
- **Only the routes passed in** become methods, so a front end lists the routes it calls and the bundle carries only their schemas.

Authentication, the request-forgery header and idempotency keys join with P1.6.2 and P1.6.3.

`pnpm --filter @sb/api-client test` runs the tests, including type tests, with a 90% coverage floor.
