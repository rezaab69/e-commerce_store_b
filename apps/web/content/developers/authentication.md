# Authentication

Which credential goes with which API, and how to look after it.

## API tokens for the Admin API

A token belongs to one store. Send its secret with every request:

```http
Authorization: Bearer sbt_…
```

Send no cookie beside it: a request with a token and a session is refused with `401`.

A token can do what its permissions allow, and never more than the person who created it could. Some things are for people only and are refused with `403` whatever the token's permissions: staff and roles, API tokens, payment accounts, domains, the plan and its invoices, erasing a customer, and transferring or closing the store. The [reference](reference/admin) has only the operations that a token can call.

A token stops working when it expires, when somebody revokes it, and while the store's plan has no API access (`plan_limit_exceeded`). It goes on working when the person who created it leaves the store.

## Apps for many stores

If other merchants shall use your program, do not ask them for a token. Register an app: they agree to it on a page of ours, and your program gets tokens of its own for each store. See [Apps](apps).

## Look after the secret

- Keep it on a server. Never put it into a web page, an app or a repository.
- Give each program a token of its own, with only the permissions it needs.
- We keep only a hash of the secret, so nobody can tell it to you again.

## Rotate a secret

**Settings → API tokens → Rotate** gives the token a new secret. The one before goes on working for as long as you choose, up to seven days. Put the new secret into your program, see that it works, and let the old one end. If somebody else may have seen the secret, let the old one stop at once.

## Publishable keys for the Storefront API

The [Storefront API](storefront-api) is what a storefront of your own uses. Its credential is a publishable key, sent as `X-Publishable-Key`. It is no secret: it reads only what every visitor of the store may see.
