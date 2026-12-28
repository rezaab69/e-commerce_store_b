# TypeScript SDK

Typed clients for the Admin API and the Storefront API, without dependencies.

The SDK has a method for each operation in the reference, under the same name, with types for what you send and get. It runs in Node.js 20 and later, and wherever else there is `fetch`. It is not on npm yet: write to support for the package.

## The Admin API

```ts
import { createAdminClient } from '@sb/sdk/admin';

const admin = createAdminClient({
  baseUrl: '{API_URL}',
  storeId: process.env.STORE_ID!,
  token: process.env.STORE_TOKEN!,
});

const lamp = await admin.createProduct({
  body: { title: 'Desk lamp', variants: [{ price: { amount: 4900 } }] },
});
await admin.updateProduct({
  params: { productId: lamp.id },
  expectedVersion: lamp.version,
  body: { status: 'active' },
});
```

`expectedVersion` becomes the header `If-Match`. The client fills in the store.

## Lists

`paginate` goes through every page:

```ts
import { paginate } from '@sb/sdk/admin';

for await (const order of paginate(admin.listOrders, { query: { limit: 100 } })) {
  console.log(order.id);
}
```

## Errors

A call that does not succeed throws a `StoreApiError`:

```ts
import { StoreApiError } from '@sb/sdk/admin';

try {
  await admin.getProduct({ params: { productId } });
} catch (error) {
  if (error instanceof StoreApiError && error.code === 'not_found') return null;
  throw error;
}
```

It has `status`, `code`, the whole `problem`, and the `requestId` to name to support.

## What it does for you

- It waits and sends a request again when the limit is reached, for as long as the API asks.
- It repeats reads, and creations under one `Idempotency-Key`, when the connection breaks. It never repeats another change, since that may have been made. `maxRetries` says how often; 2 unless you say otherwise.
- It writes a warning when you call a deprecated operation, or calls your `onDeprecated`.
- It refuses to send a credential to an address without `https`.

## The Storefront API

```ts
import { createStorefrontClient } from '@sb/sdk/storefront';

const storefront = createStorefrontClient({
  baseUrl: '{API_URL}',
  publishableKey: 'pk_…',
});
const { data } = await storefront.listStorefrontProducts();
```
