# Load baselines

What the platform bears, measured: the [capacity report](#capacity-report), then how each run is made: [storefront](#storefront), [checkout](#checkout), [noisy neighbor](#noisy-neighbor), [soak](#soak).

## Capacity report

**The design capacity is not demonstrated** (P7.7.1). NFR-SCAL-01 and NFR-SCAL-02 ask for 100 orders a second in bursts, 2,000 storefront requests a second at the origin, and 500 checkouts a minute in one store. The only machine measured so far has 2 virtual CPUs and 3.8 GB, shared with a live shop, every local service and the load generator. What it says:

| Asked for | Measured there | On 2026-12-27 |
| --- | --- | --- |
| 500 checkouts a minute in one store | 100 a minute, exact stock, no failure; at 500 it failed (2026-12-23) | Not met |
| Orders within 3 s at p95 (NFR-PERF-09) | 1.4 s during a sale at 100 a minute | Met at that rate |
| 100 orders a second | 4.6 a second over four stores | Not met |
| Other stores hardly notice (NFR-SCAL-04) | p95 241 ms beside a store that is flooded; 200 ms allowed | Nearly: it was 3.9 s before the shares of P7.7.2 |
| Nothing grows over hours | [Soak](#soak): 30 minutes, not hours | Not shown for hours |

The processors are what runs out, in the API and PostgreSQL alike, not memory or connections. A plan for how many servers a number of stores needs can only come from a run on the servers themselves: it is one of the [drills before the opening](go-live.md#2-drills-before-the-opening).

**What to try first when a server is short of processor time:** a tenth or more of the API's goes into removing secrets from its own log lines (`redactionPaths` makes 225 patterns, matched again for every line); and each cart call reads the store's settings, taxes and zones anew.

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

#### 2026-12-27 — P7-WP7

The same server, the live shop beside it, at 100 a minute as below:

| Part | Orders | Refused, sold out | Order p50 | Order p95 | Calls before it, p95 |
| --- | --- | --- | --- | --- | --- |
| `quiet` | 61 | 0 | 103 ms | 518 ms | 329 ms |
| `beside` | 121 | 0 | 853 ms | 1,375 ms | 1,125 ms |
| `sale` | 90 of 90 units | 11 | 829 ms | 1,426 ms | 956 ms |
| `throughput` | 92 (4.6 a second) | 0 | 1,005 ms | 1,411 ms | 972 ms |

No call failed and the stock was exact. The sale is slower than on 2026-12-23. The cause was not looked for: the two runs shared the machine with different things, and three phases of features lie between them.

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

## Noisy neighbor

One store is asked far beyond its limit while another is asked calmly (P7.7.2), against NFR-SCAL-04 and the 200 ms of NFR-PERF-03.

```sh
pnpm load:noisy          # 300 requests a second to one store, 10 to another
pnpm load:noisy 100
```

It needs what the checkout's run needs. For a minute the calm store is measured alone, for a minute beside the other.

| 2026-12-27, the same server | Calm store, median | p95 | p99 |
| --- | --- | --- | --- |
| Alone | 18 ms | 29 ms | 41 ms |
| Beside, before | 3,441 ms | 3,938 ms | 4,494 ms |
| Beside, with a store's share of the connections | 144 ms | 241 ms | 407 ms |

The loud store got its 50 answers a second and 429 for the rest, in both runs; no request failed. Before, those 50 held every database connection, and the calm store's requests waited behind them. Now a store holds at most half ([system architecture §7](../architecture/01-system-architecture.md)). The remaining 41 ms over the target are the processors, which the load generator fills too; the run is repeated on the servers. The limits themselves (50 a second for each client and store) stay.

## Soak

A steady load for hours over six stores (P7.7.1): page views, and shoppers who order. Its question is whether the last tenth is as fast as the first.

```sh
pnpm load:soak                 # two hours, 5 pages a second, 20 orders a minute
pnpm load:soak 30 3 12         # minutes, pages a second, orders a minute
```

It needs the storefront too, built and started. Watch memory, connections and queues meanwhile ("Overview" in Grafana).

| 2026-12-27, the same server: 30 minutes, 3 pages a second, 12 orders a minute | First tenth | Middle | Last tenth |
| --- | --- | --- | --- |
| Page, first byte, median / p95 | 32 / 118 ms | 30 / 86 ms | 30 / 113 ms |
| Order, median / p95 | 72 / 199 ms | 68 / 138 ms | 63 / 246 ms |

All 360 orders were placed and every request was answered as it should. From the first minute to the last, the API stayed between 437 and 492 MB, the worker between 316 and 429, the storefront between 239 and 297, PostgreSQL between 8 and 15 connections, and no queue grew. Half an hour finds a fast leak, not a slow one: two hours or more are run on the servers.
