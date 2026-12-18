// P3.10.4: the storefront's load baseline, run by k6 (`pnpm load:storefront`, see run.ts). Two
// scenarios, one after the other, against one store (by default the seeded `demo-large`):
//
// - cached: the same pages again and again (home, catalog, a collection, twenty products), as
//   shoppers browse a store's busy pages; after a warm-up, every Storefront API answer comes from
//   the storefront's shared cache (P3-WP9).
// - uncached: product pages no one asked for before, one request each, from the store's sitemap
//   in an order this run picks, so their Storefront API answers miss the shared cache.
//
// NFR-PERF-02: time to first byte at most 600 ms at the 95th percentile at the origin. k6 sends
// its requests from the same machine, so `http_req_waiting` is the time to first byte.
//
// This file runs in k6's JavaScript runtime, not in Node: it is outside the TypeScript project.
import { check } from 'k6';
import exec from 'k6/execution';
import http from 'k6/http';

const HANDLE = __ENV.STORE_HANDLE || 'demo-large';
const PORT = __ENV.STORES_PORT || '3000';
const HOST = `${HANDLE}.stores.localhost`;
const ORIGIN = `http://${HOST}:${PORT}`;
const CACHED_RATE = Number(__ENV.CACHED_RATE || '10');
const UNCACHED_RATE = Number(__ENV.UNCACHED_RATE || '2');
const DURATION_S = Number(__ENV.DURATION_S || '60');
const PRODUCTS_CACHED = 20;

export const options = {
  // `*.localhost` names resolve to this machine; k6's resolver does not know that.
  hosts: { [HOST]: '127.0.0.1' },
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  scenarios: {
    warm: {
      executor: 'shared-iterations',
      exec: 'warm',
      vus: 1,
      iterations: 1,
      maxDuration: '2m',
    },
    cached: {
      executor: 'constant-arrival-rate',
      exec: 'cached',
      startTime: '2m',
      rate: CACHED_RATE,
      duration: `${DURATION_S}s`,
      preAllocatedVUs: 20,
      maxVUs: 50,
    },
    uncached: {
      executor: 'constant-arrival-rate',
      exec: 'uncached',
      startTime: `${120 + DURATION_S + 10}s`,
      rate: UNCACHED_RATE,
      duration: `${DURATION_S}s`,
      preAllocatedVUs: 10,
      maxVUs: 30,
    },
  },
  thresholds: {
    'http_req_waiting{scenario:cached}': ['p(95)<600'],
    'http_req_waiting{scenario:uncached}': ['p(95)<600'],
    'http_req_failed{scenario:cached}': ['rate<0.01'],
    'http_req_failed{scenario:uncached}': ['rate<0.01'],
    checks: ['rate>0.99'],
    // Every scenario sends requests; k6 also reports the count of each this way.
    'http_reqs{scenario:cached}': ['count>0'],
    'http_reqs{scenario:uncached}': ['count>0'],
  },
};

/** The page addresses of one of the store's sitemaps. */
function sitemapUrls(path) {
  const answer = http.get(`${ORIGIN}${path}`, { tags: { name: 'sitemap' } });
  if (answer.status !== 200) throw new Error(`${path} answered ${answer.status}`);
  // k6's runtime has no `URL`: the path is what follows the origin.
  return [...answer.body.matchAll(/<loc>https?:\/\/[^/<]+(\/[^<]*)<\/loc>/g)].map(
    (match) => match[1],
  );
}

export function setup() {
  const sitemaps = sitemapUrls('/sitemap.xml').filter((path) => path.includes('/products-'));
  const products = sitemaps.flatMap(sitemapUrls);
  const needed = PRODUCTS_CACHED + UNCACHED_RATE * DURATION_S;
  if (products.length < needed) {
    throw new Error(`${HANDLE} lists ${products.length} products; the run needs ${needed}`);
  }
  // A different stretch of the catalog on every run, so that a run soon after another still
  // finds product pages whose answers are not in the shared cache.
  const start = Math.floor(Math.random() * products.length);
  const shuffled = [...products.slice(start), ...products.slice(0, start)];
  const cached = shuffled.slice(0, PRODUCTS_CACHED);
  return {
    cached: ['/', '/collections', ...cached],
    uncached: shuffled.slice(PRODUCTS_CACHED, needed),
  };
}

function visit(path) {
  const answer = http.get(`${ORIGIN}${path}`, {
    tags: { name: path.startsWith('/products/') ? 'product' : path },
  });
  check(answer, { 'answered 200': (r) => r.status === 200 });
}

export function warm(data) {
  for (const path of data.cached) visit(path);
}

export function cached(data) {
  visit(data.cached[exec.scenario.iterationInTest % data.cached.length]);
}

export function uncached(data) {
  visit(data.uncached[exec.scenario.iterationInTest % data.uncached.length]);
}

function trend(metric) {
  const values = metric?.values ?? {};
  return Object.fromEntries(
    ['med', 'p(90)', 'p(95)', 'p(99)', 'max'].map((key) => [key, Math.round(values[key] ?? 0)]),
  );
}

export function handleSummary(data) {
  const scenario = (name) => ({
    requests: data.metrics[`http_reqs{scenario:${name}}`]?.values.count ?? null,
    ttfbMs: trend(data.metrics[`http_req_waiting{scenario:${name}}`]),
    failed: data.metrics[`http_req_failed{scenario:${name}}`]?.values.rate ?? null,
  });
  const report = {
    store: HANDLE,
    rates: { cached: CACHED_RATE, uncached: UNCACHED_RATE, durationS: DURATION_S },
    cached: scenario('cached'),
    uncached: scenario('uncached'),
    thresholds: Object.fromEntries(
      Object.entries(data.metrics)
        .filter(([, metric]) => metric.thresholds !== undefined)
        .map(([name, metric]) => [
          name,
          Object.values(metric.thresholds).every((threshold) => threshold.ok),
        ]),
    ),
  };
  return {
    stdout: `${JSON.stringify(report, null, 2)}\n`,
    '/reports/storefront-load.json': JSON.stringify(data, null, 2),
  };
}
