# Requests and lists

How to read lists, change things without losing somebody else's work, and send a request again without harm.

Requests and answers are JSON in UTF-8. A body may have up to 1 MiB. Moments are in UTC, such as `2027-01-15T09:30:00.000Z`. Identifiers are text with a prefix that says what they are of, such as `prod_…`; do not take them apart.

## Money

An amount is a whole number in the smallest unit of its currency, beside the currency's code:

```json
{ "amount": 4900, "currency": "EUR" }
```

Not every currency has two decimals: 4,900 yen are `4900`, and 4.900 Kuwaiti dinars are `4900` as well.

## Lists

A list answers a page at a time:

```json
{
  "data": [{ "id": "prod_…", "title": "Desk lamp" }],
  "page": { "nextCursor": "eyJ1…", "hasMore": true }
}
```

Ask for the next page with `cursor` set to `page.nextCursor`, and the same filters and sort. It is `null` on the last page. `limit` says how many items a page has: 25 unless given, 100 at most. Nothing is skipped or repeated when the list changes meanwhile.

Sort with `sort=title`, or `sort=-title` for the other direction. The reference says which filters and sorts each list has.

## Changing something

Things that several people may change have a `version`. The answer carries it as the header `ETag`, in quotes. Send it back as `If-Match` with your change:

```sh
curl --request PATCH "{API_URL}/admin/v1/stores/$STORE_ID/products/prod_…" \
  --header "Authorization: Bearer $STORE_TOKEN" \
  --header "Content-Type: application/json" \
  --header 'If-Match: "3"' \
  --data '{ "status": "active" }'
```

If somebody changed it in between, the answer is `412` with the code `version_conflict`, and `current` has it as it is now. Apply your change to that and send it again with the new version. Without `If-Match` the answer is `428`.

## Sending a request again

When the connection breaks, you cannot know whether a `POST` arrived. Give it an `Idempotency-Key` of your choice, such as a random UUID, and send it again with the same key and the same body: for 24 hours you get the first answer, and nothing happens twice. A few operations, such as refunds, refuse a request without a key.

The same key with another body answers `409` with `idempotency_conflict`. While the first request is still running, the answer is `409` with `conflict`: wait a moment and send it again.

## Long work

Imports and exports are jobs. Create one, then ask for it every few seconds until its `status` is `succeeded` or `failed`. A store runs two at once, and a finished job is kept for seven days.
