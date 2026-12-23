# Load baselines

The storefront's, and below it [the checkout's](#checkout).

## Storefront

The storefront's load baseline (P3.10.4, testing strategy §8), against NFR-PERF-02: a page rendered at the origin answers its first byte within 600 ms at the 95th percentile. Each new baseline is added at the top, with the change it measured. A run on a different machine is not comparable with this one; compare runs on the same kind of machine.

### How to run it

```sh
pnpm load:storefront              # the seeded demo-large store
pnpm load:storefront <handle>     # another store; it needs at least 140 products in its sitemap
```

It needs `pnpm infra:up`, the demo seed (`pnpm db:seed`, which creates `demo-large`), the API with its worker, and a storefront built for production (`pnpm --filter @sb/storefront build`, then `start`). `SB_E2E_STORES_PORT` points it at a storefront on another port. k6 runs in the image of the `k6` stage of `tools/ci/scanners.Dockerfile`; the script is `e2e/load/storefront.k6.js`, and the full k6 summary goes to `e2e/.quality/load/storefront-load.json`.

The run has two scenarios, one after the other, at a constant arrival rate:

- **cached:** 10 page views a second for 60 seconds over the home page, the catalog and 20 product pages, after one warm-up view of each. Every Storefront API answer comes from the storefront's shared cache (P3-WP9).
- **uncached:** 2 page views a second for 60 seconds, each a product page not requested before in the run, taken from the store's sitemap at a point the run picks at random. Their Storefront API answers miss the shared cache; the theme, menus and the store's settings are shared with every page and stay cached.

k6 sends its requests from the same machine, so its `http_req_waiting` is the time to first byte. Thresholds: p95 at most 600 ms in each scenario, fewer than 1 % failed requests, and 99 % of the answers a 200.

### Storefront baselines

#### 2026-12-18 — P3-WP10

Machine: the development server, 2 virtual CPUs (Intel Xeon, Skylake) and 3.8 GB of memory, shared by the local services in Docker, the API with its worker (development mode) and the storefront (`next start`, production build), and k6 itself. Store: `demo-large`, 10,000 products. The storefront's first flush waits up to 250 ms for its sections' data (storefront §6.1).

| Scenario | Rate | Requests | TTFB median | p90 | p95 | p99 | max | Failed |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| cached | 10/s | 601 | 48 ms | 81 ms | 123 ms | 331 ms | 614 ms | 0 % |
| uncached | 2/s | 121 | 83 ms | 108 ms | 122 ms | 194 ms | 283 ms | 0 % |

Every threshold passed and no iteration was dropped (at most 30 virtual users).

**The API read cache** (P3-WP3's follow-up, carried to P3-WP10): not needed. Pages whose answers miss the shared cache stay at 122 ms at p95, a fifth of the target, so a cache of reads in the API would not change the verdict. The question is asked again with P4's baseline, which adds the cart and checkout, and at P7's full run on production-sized machines.

## Checkout

Checkouts through the Storefront API (P4.12.1), against NFR-SCAL-02 (one store sustains 500 checkouts a minute, nothing is oversold, and other stores' p95 changes by at most 10 %) and NFR-PERF-09 (an order within 3 s at the 95th percentile).

```sh
pnpm load:checkout          # a sale at 500 checkouts a minute
pnpm load:checkout 100      # at another rate, for a machine that cannot
```

It needs `pnpm infra:up` and the API with its worker, built rather than in watch mode (`pnpm --filter @sb/api build`, then `start` and `start:worker`). `SB_E2E_API_URL` points it at an API on another port. It makes two accounts with six stores, which stay in the local database. Every shopper makes a cart, gives an address, chooses the delivery and orders with cash on delivery: a gateway's own time is not in the figures. Three parts: another store alone (`quiet`, 2 a second for 30 s); the sale for a minute, with units for nine shoppers in ten, while the other store goes on (`beside`); then 12 shoppers at once over four stores for 20 s (`throughput`). Afterwards the stock must say that every unit was sold exactly once.

### Checkout baselines

#### 2026-12-23 — P4-WP12

The same development server as above: 2 virtual CPUs and 3.8 GB, shared by the local services, the API, the worker, k6, and a live deployment.

At 100 checkouts a minute, with 120 a minute in the other store:

| Part | Orders | Refused, sold out | Order p50 | Order p95 | Calls before it, p95 |
| --- | --- | --- | --- | --- | --- |
| `quiet` | 61 | 0 | 194 ms | 417 ms | 250 ms |
| `beside` | 120 | 0 | 480 ms | 925 ms | 561 ms |
| `sale` | 90 of 90 units | 10 | 503 ms | 996 ms | 542 ms |
| `throughput` | 109 (5.5 a second) | 0 | 812 ms | 1,111 ms | 796 ms |

No call failed. The stock was exact: 90 sold, none reserved.

**At 500 a minute this machine fails.** In a minute 310 of the 450 units were sold, orders took 9.0 s at p95, 217 shoppers were never started, and 28 requests answered 500 because no database connection came free within 5 s. The CPUs had no idle time, and the profile of the API shows no part of the code that stands out: the time goes to many short queries. PostgreSQL's connections waited for the API, not for each other.

So NFR-SCAL-02 is **not demonstrated**: neither the rate, nor the 10 % for other stores (their p95 rose by 122 % at the lower rate, on shared CPUs). No oversell was seen here, and `payment-faults.int.test.ts` has 40 shoppers race for 7 units, half of them paying online. The run is repeated on staging-sized machines (P0-WP8) and in P7.

**The API read cache**, asked again: still open. Each cart call reads the store's settings, taxes, shipping zones and prices again, and that work is what fills the CPUs, so caching the settings is the first thing to try if the run on staging-sized machines misses the target.
