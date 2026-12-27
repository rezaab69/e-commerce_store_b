// P7.7.1: a steady, realistic load for hours, run by k6 (`pnpm load:soak`, see soak.ts, which makes
// the stores). Shoppers look at pages of several stores, and some of them order. What must not
// happen is that the last tenth is slower than the first: something grows, or leaks.
//
// This file runs in k6's JavaScript runtime, not in Node: it is outside the TypeScript project.
import { check } from 'k6';
import exec from 'k6/execution';
import http from 'k6/http';
import { Counter, Trend } from 'k6/metrics';

const { api, storesPort, stores } = JSON.parse(open('/reports/soak-stores.json'));
const MINUTES = Number(__ENV.MINUTES || '120');
const PAGES = Number(__ENV.PAGES || '5');
const ORDERS = Number(__ENV.ORDERS || '20');

const PARTS = ['first', 'middle', 'last'];
const pages = Object.fromEntries(PARTS.map((part) => [part, new Trend(`sb_page_${part}`, true)]));
const orders = Object.fromEntries(PARTS.map((part) => [part, new Trend(`sb_order_${part}`, true)]));
const placed = new Counter('sb_placed');

export const options = {
  // `*.localhost` names resolve to this machine; k6's resolver does not know that.
  hosts: Object.fromEntries(
    stores.map(({ handle }) => [`${handle}.stores.localhost`, '127.0.0.1']),
  ),
  summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max'],
  scenarios: {
    pages: {
      executor: 'constant-arrival-rate',
      exec: 'look',
      rate: PAGES,
      duration: `${MINUTES}m`,
      preAllocatedVUs: 20,
      maxVUs: 100,
    },
    orders: {
      executor: 'constant-arrival-rate',
      exec: 'order',
      rate: ORDERS,
      timeUnit: '1m',
      duration: `${MINUTES}m`,
      preAllocatedVUs: 10,
      maxVUs: 50,
    },
  },
  thresholds: {
    checks: ['rate>0.999'],
    sb_page_last: ['p(95)<600'],
    sb_order_last: ['p(95)<3000'],
  },
};

/** The first and the last tenth are compared; the first minute warms the caches. */
function part() {
  const minute = exec.instance.currentTestRunDuration / 60_000;
  const tenth = Math.max(1, MINUTES / 10);
  if (minute < 1) return null;
  if (minute < 1 + tenth) return 'first';
  return minute >= MINUTES - tenth ? 'last' : 'middle';
}

function record(trends, duration) {
  const now = part();
  if (now !== null) trends[now].add(duration);
}

const storeOf = () => stores[exec.scenario.iterationInTest % stores.length];

export function look() {
  const { handle } = storeOf();
  const path = ['/', '/collections', '/search?q=load'][exec.scenario.iterationInTest % 3];
  const reply = http.get(`http://${handle}.stores.localhost:${storesPort}${path}`);
  check(reply, { 'page answered 200': ({ status }) => status === 200 });
  record(pages, reply.timings.waiting);
}

const ADDRESS = {
  firstName: 'Ada',
  lastName: 'Lovelace',
  address1: 'Hauptstraße 1',
  city: 'Berlin',
  postalCode: '10115',
  countryCode: 'DE',
};

export function order() {
  const store = storeOf();
  const headers = { 'content-type': 'application/json', 'x-publishable-key': store.key };
  const send = (method, path, body, expected) => {
    const reply = http.request(method, `${api}/storefront/v1${path}`, JSON.stringify(body), {
      headers,
    });
    const isAnswered = check(reply, { 'call answered': ({ status }) => status === expected });
    if (!isAnswered)
      console.error(`${method} ${path} ${reply.status} ${String(reply.body).slice(0, 300)}`);
    return isAnswered ? reply : null;
  };
  const lines = [{ variantId: store.variantId, quantity: 1 }];
  const cart = send('POST', '/carts', { lines }, 201)?.json();
  if (!cart) return;
  headers['x-cart-token'] = cart.token;
  const email = `soak-${exec.scenario.iterationInTest}@example.test`;
  const at = `/carts/${cart.id}`;
  if (!send('PATCH', at, { email, shippingAddress: ADDRESS }, 200)) return;
  if (!send('PUT', `${at}/shipping-rate`, { code: store.rateCode }, 200)) return;
  const done = send('POST', `${at}/complete`, { paymentMethodId: store.methodId }, 200);
  if (!done) return;
  placed.add(1);
  record(orders, done.timings.duration);
}

export function handleSummary({ metrics }) {
  const of = (name) => {
    const values = metrics[name]?.values ?? {};
    return Object.fromEntries(
      ['med', 'p(95)', 'p(99)', 'max'].map((key) => [key, Math.round(values[key] ?? 0)]),
    );
  };
  const report = {
    minutes: MINUTES,
    pagesPerSecond: PAGES,
    ordersPerMinute: ORDERS,
    placed: metrics.sb_placed?.values.count ?? 0,
    pagesMs: Object.fromEntries(PARTS.map((name) => [name, of(`sb_page_${name}`)])),
    ordersMs: Object.fromEntries(PARTS.map((name) => [name, of(`sb_order_${name}`)])),
    checks: metrics.checks?.values.rate ?? 0,
    dropped: metrics.dropped_iterations?.values.count ?? 0,
  };
  const text = `${JSON.stringify(report, null, 2)}\n`;
  return { stdout: text, '/reports/soak-load.json': text };
}
