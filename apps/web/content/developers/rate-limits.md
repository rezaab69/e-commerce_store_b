# Rate limits

How much a program can ask for, and how to stay below it.

Each API token has a limit of its own in the store: 20 requests a second on average, and up to 40 at once. Other tokens and the people in the admin do not use it up.

The Storefront API allows 50 requests a second for each store and address, and up to 100 at once. Changes to one cart are limited to 10 a second.

## What the answers say

- `RateLimit-Limit`: how many requests you can send at once.
- `RateLimit-Remaining`: how many of them are left now.
- `RateLimit-Reset`: in how many seconds all are there again.

Over the limit the answer is `429` with `Retry-After`, the seconds to wait. Nothing was done, so you can send the same request again after that.

## Ask for less

- Read lists with `limit=100`.
- Keep what you read, and ask only for what changed: sort by `-updatedAt` and stop at the first item you know.
- Use an export for everything at once, not a request for each item.

## See what a token uses

**Settings → API tokens → Usage** shows what each token called in the last 30 days, and how many requests were refused, over the limit or failed.
