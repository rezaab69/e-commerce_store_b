# Errors

What an answer looks like when something is wrong, and what to do about it.

An error is a problem document ([RFC 9457](https://www.rfc-editor.org/rfc/rfc9457)) with the content type `application/problem+json`:

```json
{
  "title": "Validation failed",
  "status": 422,
  "code": "validation_error",
  "detail": "One or more fields are invalid.",
  "requestId": "req_…",
  "errors": [
    {
      "path": "variants[0].price.amount",
      "code": "too_small",
      "message": "Must be zero or greater."
    }
  ],
  "meta": {}
}
```

Decide by `code`, which does not change. `detail` is for people and may. `errors` names every field that is wrong at once. New codes can be added at any time, so treat one you do not know by its status. If you write to support, name the `requestId`.

## Your request has to change

- `bad_request` (400): the body is no valid JSON, or a header is malformed.
- `unauthenticated` (401): the credential is missing, wrong, expired or revoked.
- `forbidden` (403): the token lacks the permission in `meta.permission`, or only people can do this.
- `plan_limit_exceeded` (403): the store's plan does not allow it. `meta.entitlement` says what is missing.
- `store_out_of_service` (403): the store is suspended or closed. It can be read, not changed.
- `not_found` (404): it does not exist, or it is of another store.
- `conflict` (409): it does not fit what is there, such as a handle that is taken.
- `idempotency_conflict` (409): the key was used with another body.
- `insufficient_stock` and `cart_locked` (409): the cart cannot be changed or ordered like this.
- `version_conflict` (412) and `precondition_required` (428): see [Requests and lists](requests).
- `payload_too_large` (413) and `unsupported_media_type` (415): the body is over 1 MiB, or no JSON.
- `validation_error` and `discount_not_applicable` (422): fields are wrong. `errors` says which.
- `payment_failed` (402): the payment provider declined.

## The same request can work later

- `rate_limited` (429): wait for as many seconds as `Retry-After` says. See [Rate limits](rate-limits).
- `internal_error` (500): our fault. Read again freely; repeat a change only with an `Idempotency-Key`.
- `provider_unavailable` (503): a service behind us does not answer. Try again in a minute.

Wait longer after each attempt, and give up after a few.
