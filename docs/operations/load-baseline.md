# Storefront load baseline

The storefront's load baseline (P3.10.4, testing strategy §8), against NFR-PERF-02: a page rendered at the origin answers its first byte within 600 ms at the 95th percentile. Each new baseline is added at the top, with the change it measured. A run on a different machine is not comparable with this one; compare runs on the same kind of machine.

## How to run it

```sh
pnpm load:storefront              # the seeded demo-large store
pnpm load:storefront <handle>     # another store; it needs at least 140 products in its sitemap
```

It needs `pnpm infra:up`, the demo seed (`pnpm db:seed`, which creates `demo-large`), the API with its worker, and a storefront built for production (`pnpm --filter @sb/storefront build`, then `start`). `SB_E2E_STORES_PORT` points it at a storefront on another port. k6 runs in the image of the `k6` stage of `tools/ci/scanners.Dockerfile`; the script is `e2e/load/storefront.k6.js`, and the full k6 summary goes to `e2e/.quality/load/storefront-load.json`.

The run has two scenarios, one after the other, at a constant arrival rate:

- **cached:** 10 page views a second for 60 seconds over the home page, the catalog and 20 product pages, after one warm-up view of each. Every Storefront API answer comes from the storefront's shared cache (P3-WP9).
- **uncached:** 2 page views a second for 60 seconds, each a product page not requested before in the run, taken from the store's sitemap at a point the run picks at random. Their Storefront API answers miss the shared cache; the theme, menus and the store's settings are shared with every page and stay cached.

k6 sends its requests from the same machine, so its `http_req_waiting` is the time to first byte. Thresholds: p95 at most 600 ms in each scenario, fewer than 1 % failed requests, and 99 % of the answers a 200.

## Baselines

### 2026-12-18 — P3-WP10

Machine: the development server, 2 virtual CPUs (Intel Xeon, Skylake) and 3.8 GB of memory, shared by the local services in Docker, the API with its worker (development mode) and the storefront (`next start`, production build), and k6 itself. Store: `demo-large`, 10,000 products. The storefront's first flush waits up to 250 ms for its sections' data (storefront §6.1).

| Scenario | Rate | Requests | TTFB median | p90 | p95 | p99 | max | Failed |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| cached | 10/s | 601 | 48 ms | 81 ms | 123 ms | 331 ms | 614 ms | 0 % |
| uncached | 2/s | 121 | 83 ms | 108 ms | 122 ms | 194 ms | 283 ms | 0 % |

Every threshold passed and no iteration was dropped (at most 30 virtual users).

**The API read cache** (P3-WP3's follow-up, carried to P3-WP10): not needed. Pages whose answers miss the shared cache stay at 122 ms at p95, a fifth of the target, so a cache of reads in the API would not change the verdict. The question is asked again with P4's baseline, which adds the cart and checkout, and at P7's full run on production-sized machines.
