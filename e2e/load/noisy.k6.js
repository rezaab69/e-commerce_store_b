// P7.7.2: one store asked at many times its limit (50 requests a second for a client, API design
// §8), beside one asked calmly; run by k6 (`pnpm load:noisy`, see noisy.ts, which makes the stores).
//
// - alone: the calm store by itself, for its latency.
// - beside: the same, while `loud` asks the other store.
//
// The two stores have a bucket each, though k6 has one address: what is measured is whether one
// store's requests are refused early enough to leave the others their share.
//
// This file runs in k6's JavaScript runtime, not in Node: it is outside the TypeScript project.
import { check } from 'k6';
import http from 'k6/http';
import { Counter } from 'k6/metrics';

const { api, loud, calm } = JSON.parse(open('/reports/noisy-stores.json'));
const LOUD_RATE = Number(__ENV.LOUD_RATE || '300');
const PART_S = 60;
const SETTLE_S = 5;

const answered = new Counter('sb_loud_answered');
const limited = new Counter('sb_loud_limited');

const asCalm = {
  executor: 'constant-arrival-rate',
  exec: 'askCalm',
  rate: 10,
  duration: `${PART_S}s`,
  preAllocatedVUs: 10,
  maxVUs: 40,
};

export const options = {
  summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max'],
  scenarios: {
    alone: asCalm,
    beside: { ...asCalm, startTime: `${PART_S + SETTLE_S}s` },
    loud: {
      executor: 'constant-arrival-rate',
      exec: 'askLoud',
      startTime: `${PART_S + SETTLE_S}s`,
      rate: LOUD_RATE,
      duration: `${PART_S}s`,
      preAllocatedVUs: 50,
      maxVUs: 200,
    },
  },
  thresholds: {
    // The calm store is never refused, and stays within NFR-PERF-03.
    'checks{scenario:alone}': ['rate>0.99'],
    'checks{scenario:beside}': ['rate>0.99'],
    'http_req_duration{scenario:alone}': ['p(95)<200'],
    'http_req_duration{scenario:beside}': ['p(95)<200'],
    // The loud one is held to its limit: refused, and never an error of ours.
    'checks{scenario:loud}': ['rate>0.99'],
    sb_loud_limited: ['count>0'],
  },
};

function products(store) {
  return http.get(`${api}/storefront/v1/products?limit=20`, {
    headers: { 'x-publishable-key': store.key },
    responseCallback: http.expectedStatuses(200, 429),
  });
}

export function askCalm() {
  check(products(calm), { 'answered 200': ({ status }) => status === 200 });
}

export function askLoud() {
  const { status } = products(loud);
  (status === 429 ? limited : answered).add(1);
  check(status, { 'answered or limited': (code) => code === 200 || code === 429 });
}

export function handleSummary({ metrics }) {
  const latency = (scenario) => {
    const values = metrics[`http_req_duration{scenario:${scenario}}`]?.values ?? {};
    return Object.fromEntries(
      ['med', 'p(95)', 'p(99)', 'max'].map((key) => [key, Math.round(values[key] ?? 0)]),
    );
  };
  const [before, during] = [latency('alone'), latency('beside')];
  const report = {
    loudRate: LOUD_RATE,
    aloneMs: before,
    besideMs: during,
    p95Change: `${Math.round(((during['p(95)'] - before['p(95)']) / before['p(95)']) * 100)} %`,
    loudAnswered: metrics.sb_loud_answered?.values.count ?? 0,
    loudLimited: metrics.sb_loud_limited?.values.count ?? 0,
    dropped: metrics.dropped_iterations?.values.count ?? 0,
  };
  const text = `${JSON.stringify(report, null, 2)}\n`;
  return { stdout: text, '/reports/noisy-load.json': text };
}
