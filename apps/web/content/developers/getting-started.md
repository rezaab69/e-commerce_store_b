# Getting started

From an API token to a program that adds a product and reads it back.

Everything a merchant does in the admin goes through the Admin API, and your programs can use the same API for a store. You need a store whose plan includes API access, and somebody who may manage its API tokens.

## Create a token

In the admin, open **Settings → API tokens** and choose **Create token**. Give it the permissions **Store: See**, **Products: See** and **Products: Change**, and copy its secret. You see the secret once. It begins with `sbt_`.

You also need the identifier of the store. It begins with `store_` and is in the address of every page of the admin, after `/stores/`.

Keep both in the environment of your program, never in its source:

```sh
export STORE_ID="store_…"
export STORE_TOKEN="sbt_…"
```

## Make the first request

Every operation of the Admin API is under the address of the store:

```sh
curl "{API_URL}/admin/v1/stores/$STORE_ID" \
  --header "Authorization: Bearer $STORE_TOKEN"
```

The answer is the store, in JSON. A `401` means that the token is wrong, expired, revoked or of another store. A `403` with the code `forbidden` means that it works, but lacks the permission that `meta.permission` names.

## Add a product

```sh
curl "{API_URL}/admin/v1/stores/$STORE_ID/products" \
  --header "Authorization: Bearer $STORE_TOKEN" \
  --header "Content-Type: application/json" \
  --header "Idempotency-Key: first-lamp" \
  --data '{ "title": "Desk lamp", "variants": [{ "price": { "amount": 4900 } }] }'
```

Amounts are whole numbers in the smallest unit of the store's currency: `4900` is 49.00 euros. The product is a draft until its `status` is `active`.

The `Idempotency-Key` makes the request safe to send again: with the same key and the same body you get the first answer, not a second product. [Requests and lists](requests) says more.

## Go on

- [Authentication](authentication) says what tokens can do and how to replace one without a pause.
- [Errors](errors) lists every code and what to do about it.
- The [reference of the Admin API](reference/admin) has every operation, with the permission it needs.
- The [TypeScript SDK](sdk) does the repeating parts for you.
