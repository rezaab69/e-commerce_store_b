// The endpoints of measuring and of the choice about it (P6-WP4, P6-WP5).
import { describe, expect, it } from 'vitest';

import {
  consentResponse,
  keptPurchase,
  purchaseOf,
  purchaseResponse,
  type TrackingScope,
  visitResponse,
} from './tracking.ts';

const ID = '7b0c1a52-3f44-4a4e-9a51-0d1f2f3a4b5c';

function world(
  body: unknown,
  headers: Record<string, string> = { 'sec-fetch-site': 'same-origin' },
) {
  const told: unknown[] = [];
  const failures: unknown[] = [];
  const state = { fails: false };
  const tell = (what: unknown) => {
    told.push(what);
    return state.fails ? Promise.reject(new Error('Away')) : Promise.resolve(undefined);
  };
  const scope: TrackingScope = {
    request: new Request('https://lamps.example.com/visit', {
      method: 'POST',
      headers,
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    api: {
      recordStorefrontEvent: ({ body: event }) => tell(event),
      recordConsent: ({ body: choice }) => tell(choice),
    },
    onFailure: (error) => failures.push(error),
  };
  return { failures, scope, state, told };
}

describe('a page view (ANL-003)', () => {
  const VIEW = { type: 'page_view', path: '/', referrer: 'https://www.google.com/' };

  it('is told to the API, and never fails for the shopper', async () => {
    const { failures, scope, state, told } = world(VIEW);
    state.fails = true;
    expect((await visitResponse(scope)).status).toBe(204);
    expect(told).toEqual([VIEW]);
    expect(failures).toHaveLength(1);
  });

  it('comes only from a page of the store, and says only what a page may', async () => {
    const foreign = world(VIEW, { 'sec-fetch-site': 'same-site' });
    expect((await visitResponse(foreign.scope)).status).toBe(403);
    for (const body of ['nonsense', { type: 'purchase', path: '/' }, { ...VIEW, path: 'x' }]) {
      const { scope, told } = world(body);
      expect((await visitResponse(scope)).status).toBe(400);
      expect(told).toEqual([]);
    }
    expect((await visitResponse(world('x'.repeat(5_000)).scope)).status).toBe(413);
  });
});

describe('the choice (SFR-011)', () => {
  it('is recorded with the version of the question', async () => {
    const choice = { id: ID, analytics: true, marketing: false, region: 'opt_in' };
    const { scope, told } = world(choice);
    expect((await consentResponse(scope)).status).toBe(204);
    expect(told).toEqual([
      { consentId: ID, analytics: true, marketing: false, region: 'opt_in', version: 1 },
    ]);
    const away = world(choice);
    away.state.fails = true;
    expect((await consentResponse(away.scope)).status).toBe(503);
  });
});

describe('the purchase for pixels (SFR-012)', () => {
  const eur = (amount: number) => ({ amount, currency: 'EUR' });
  const ORDER = {
    name: '#1001',
    test: false,
    email: 'ada@example.com',
    totals: { total: eur(3_490) },
    lines: [
      {
        variantId: 'var_1',
        title: 'Lamp',
        variantTitle: 'Red',
        quantity: 2,
        unitPrice: eur(1_500),
      },
    ],
  };
  const NOW = new Date('2026-12-25T10:00:00.000Z');

  async function ask(order: unknown, cookie: string | null) {
    const response = await purchaseResponse({
      request: new Request('https://lamps.example.com/pixels/order', {
        method: 'POST',
        headers: {
          'sec-fetch-site': 'same-origin',
          ...(cookie === null ? {} : { cookie: cookie.split(';')[0] ?? '' }),
        },
      }),
      secure: true,
      // Verified boundary: what the answer is made of.
      order: () => Promise.resolve(order as never),
      onFailure: () => undefined,
    });
    return response;
  }

  it('is told once, without a word of who bought', async () => {
    const cookie = keptPurchase('token', NOW, true);
    expect(purchaseOf(cookie.split(';')[0] ?? null, true)).toBe('token');
    const response = await ask(ORDER, cookie);
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({
      type: 'purchase',
      orderId: '#1001',
      currency: 'EUR',
      value: 34.9,
      items: [{ id: 'var_1', name: 'Lamp', variant: 'Red', price: 15, quantity: 2 }],
    });
    expect(text).not.toContain('ada@');
    expect(response.headers.get('set-cookie')).toContain('Max-Age=0');
    expect((await ask(ORDER, null)).status).toBe(204);
  });

  it('is none for an order paid in a sandbox', async () => {
    const response = await ask({ ...ORDER, test: true }, keptPurchase('token', NOW, true));
    expect(response.status).toBe(204);
  });
});
