// P4.12.1: checkouts under load, run by k6 (`pnpm load:checkout`, see checkout.ts, which makes the
// stores and reads the result). Each iteration is one shopper through the Storefront API: a cart,
// the address, the delivery, and the order, paid on delivery. Three parts, one after the other:
//
// - quiet: another store alone, for its latency without the sale.
// - sale: one store at 500 checkouts a minute (NFR-SCAL-02) unless told otherwise, for fewer units than shoppers, while the
//   other store goes on as before (`beside`).
// - throughput: as many shoppers as there are VUs, over several stores, each with the next cart
//   as soon as the last one is an order.
//
// This file runs in k6's JavaScript runtime, not in Node: it is outside the TypeScript project.
import { check } from 'k6';
import exec from 'k6/execution';
import http from 'k6/http';
import { Counter, Trend } from 'k6/metrics';

const { api, flash, other, many, salePerMinute } = JSON.parse(
  open('/reports/checkout-stores.json'),
);
const SALE_S = 60;
const QUIET_S = 30;
const SETTLE_S = 5;
const THROUGHPUT_S = 20;

const placed = new Counter('sb_placed');
const refused = new Counter('sb_refused');
const completion = new Trend('sb_completion', true);
const shopping = new Trend('sb_shopping', true);

const beside = { executor: 'constant-arrival-rate', rate: 2, preAllocatedVUs: 10, maxVUs: 40 };

export const options = {
  summaryTrendStats: ['med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  scenarios: {
    quiet: { ...beside, exec: 'atOther', duration: `${QUIET_S}s` },
    beside: {
      ...beside,
      exec: 'atOther',
      startTime: `${QUIET_S + SETTLE_S}s`,
      duration: `${SALE_S}s`,
    },
    sale: {
      executor: 'constant-arrival-rate',
      exec: 'atFlash',
      startTime: `${QUIET_S + SETTLE_S}s`,
      rate: salePerMinute,
      timeUnit: '1m',
      duration: `${SALE_S}s`,
      preAllocatedVUs: 40,
      maxVUs: 150,
    },
    throughput: {
      executor: 'constant-vus',
      exec: 'atMany',
      startTime: `${QUIET_S + SALE_S + 3 * SETTLE_S}s`,
      vus: 12,
      duration: `${THROUGHPUT_S}s`,
    },
  },
  thresholds: {
    checks: ['rate>0.99'],
    dropped_iterations: ['count<1'],
    // NFR-PERF-09.
    'sb_completion{scenario:sale}': ['p(95)<3000'],
    'sb_completion{scenario:quiet}': ['p(95)<3000'],
    'sb_completion{scenario:beside}': ['p(95)<3000'],
    'sb_completion{scenario:throughput}': ['p(95)<3000'],
    'sb_shopping{scenario:quiet}': ['p(95)>=0'],
    'sb_shopping{scenario:beside}': ['p(95)>=0'],
    'sb_shopping{scenario:sale}': ['p(95)>=0'],
    'sb_shopping{scenario:throughput}': ['p(95)>=0'],
    ...Object.fromEntries(
      ['quiet', 'beside', 'sale', 'throughput'].flatMap((scenario) => [
        [`sb_placed{scenario:${scenario}}`, ['count>=0']],
        [`sb_refused{scenario:${scenario}}`, ['count>=0']],
      ]),
    ),
  },
};

const ADDRESS = {
  firstName: 'Ada',
  lastName: 'Lovelace',
  address1: 'Hauptstraße 1',
  city: 'Berlin',
  postalCode: '10115',
  countryCode: 'DE',
};

function shopAt(store) {
  const headers = { 'content-type': 'application/json', 'x-publishable-key': store.key };
  const send = (method, path, body, expected) => {
    const reply = http.request(method, `${api}/storefront/v1${path}`, JSON.stringify(body), {
      headers,
      responseCallback: http.expectedStatuses(...expected),
    });
    if (!check(reply, { answered: ({ status }) => expected.includes(status) })) {
      console.error(`${method} ${path} ${reply.status} ${String(reply.body).slice(0, 300)}`);
    }
    return reply;
  };
  const made = send(
    'POST',
    '/carts',
    { lines: [{ variantId: store.variantId, quantity: 1 }] },
    [201, 409, 422],
  );
  // Sold out before it was in the cart.
  if (made.status !== 201) {
    refused.add(1);
    return;
  }
  const { id, token } = made.json();
  headers['x-cart-token'] = token;
  const email = `${exec.scenario.name}-${exec.scenario.iterationInTest}@example.test`;
  const contact = send('PATCH', `/carts/${id}`, { email, shippingAddress: ADDRESS }, [200]);
  const rate = send('PUT', `/carts/${id}/shipping-rate`, { code: store.rateCode }, [200]);
  for (const reply of [made, contact, rate]) shopping.add(reply.timings.duration);
  const order = send(
    'POST',
    `/carts/${id}/complete`,
    { paymentMethodId: store.methodId },
    [200, 409, 422],
  );
  completion.add(order.timings.duration);
  if (order.status === 200) {
    placed.add(1);
    return;
  }
  refused.add(1);
  // Only the sale runs out.
  if (store !== flash) console.error(`Refused: ${String(order.body).slice(0, 300)}`);
}

export function atOther() {
  shopAt(other);
}

export function atFlash() {
  shopAt(flash);
}

export function atMany() {
  shopAt(many[exec.scenario.iterationInTest % many.length]);
}

export function handleSummary({ metrics }) {
  const values = (name, scenario) => metrics[`${name}{scenario:${scenario}}`]?.values ?? {};
  const rounded = (trend) =>
    Object.fromEntries(
      ['med', 'p(95)', 'p(99)', 'max'].map((key) => [key, Math.round(trend[key] ?? 0)]),
    );
  const part = (scenario) => ({
    placed: values('sb_placed', scenario).count ?? 0,
    refused: values('sb_refused', scenario).count ?? 0,
    completionMs: rounded(values('sb_completion', scenario)),
    shoppingMs: rounded(values('sb_shopping', scenario)),
  });
  const report = {
    quiet: part('quiet'),
    beside: part('beside'),
    sale: part('sale'),
    throughput: part('throughput'),
    throughputSeconds: THROUGHPUT_S,
    dropped: metrics.dropped_iterations?.values.count ?? 0,
    checks: metrics.checks?.values.rate ?? 0,
  };
  const text = `${JSON.stringify(report, null, 2)}\n`;
  return { stdout: text, '/reports/checkout-load.json': text };
}
