import { manualClock, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { AnalyticsEvent, AnalyticsStore, Session } from './ports.ts';
import { RecordPurchases, RecordVisits, type VisitEvent } from './recording.ts';

const STORE = '0193a9c4-1a2b-7c3d-8e4f-0000000000a1' as Uuid;
const PRODUCT = '0193a9c4-1a2b-7c3d-8e4f-0000000000a2' as Uuid;
const CART = '0193a9c4-1a2b-7c3d-8e4f-0000000000a3' as Uuid;
const ORDER = '0193a9c4-1a2b-7c3d-8e4f-0000000000a4' as Uuid;
const NOW = new Date('2026-12-25T10:00:00.000Z');
const BROWSER = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Mobile Safari/604.1';
const VISITOR = { storeId: STORE, host: 'lamps.example', ip: '203.0.113.7', userAgent: BROWSER };
const PAGE: VisitEvent = { type: 'page_view', path: '/', productId: null, cartId: null };

function recording() {
  const events: AnalyticsEvent[] = [];
  const noted: unknown[] = [];
  const visits = new Map<string, Session>();
  let next = 0;
  const ids = {
    next: () => {
      next += 1;
      return `0193a9c4-1a2b-7c3d-8e4f-${String(next).padStart(12, '0')}` as Uuid;
    },
  };
  // Only `append` is used by these use cases.
  const store = () =>
    ({
      append: (event: AnalyticsEvent) => {
        events.push(event);
        return Promise.resolve();
      },
    }) as unknown as AnalyticsStore;
  const record = new RecordVisits({
    clock: manualClock(NOW),
    ids,
    store,
    sessions: {
      visitor: (_store, ip) => Promise.resolve(`visitor-${ip}`),
      current: (_store, visitor) => Promise.resolve(visits.get(visitor) ?? null),
      begin: (_store, visitor, session) => {
        visits.set(visitor, session);
        return Promise.resolve(session);
      },
      end: (_store, visitor) => {
        visits.delete(visitor);
        return Promise.resolve();
      },
    },
    carts: {
      note: (cartId, attribution) => {
        noted.push({ cartId, ...attribution });
        return Promise.resolve();
      },
    },
  });
  return {
    events,
    noted,
    record,
    purchases: new RecordPurchases({ ids, store }),
    see: async (event: VisitEvent, visitor = VISITOR) => {
      const visit = await record.visitOf(event, visitor);
      if (visit !== null) await record.record(event, visit, visitor.userAgent);
      return visit;
    },
  };
}

describe('recording what visitors do (P6.4.1, ANL-003)', () => {
  it('begins a visit with a page, and keeps where it came from to its end', async () => {
    const { see, events } = recording();
    await see({ ...PAGE, campaign: { source: 'news', medium: 'email', term: 'lamp' } });
    await see({
      ...PAGE,
      type: 'product_view',
      path: '/products/lamp',
      productId: PRODUCT,
      referrer: 'https://www.google.com/',
    });

    expect(events).toMatchObject([
      { type: 'page_view', source: 'news', medium: 'email', device: 'mobile' },
      { type: 'product_view', source: 'news', medium: 'email', productId: PRODUCT },
    ]);
    expect(events[0]?.utm).toEqual({ term: 'lamp' });
    expect(events[1]?.sessionId).toBe(events[0]?.sessionId);
    // Of the address, only the pseudonym made of it.
    expect(JSON.stringify(events)).not.toContain(`"${VISITOR.ip}"`);
  });

  it('begins another visit when a campaign brings the visitor back, and only then', async () => {
    const { see, events, noted } = recording();
    await see(PAGE);
    const campaign = { source: 'instagram', campaign: 'autumn' };
    await see({ ...PAGE, campaign });
    // The same link again, and the pages after it, are the same visit.
    await see({ ...PAGE, campaign });
    await see(PAGE);
    await see({ ...PAGE, campaign: { term: 'lamp' } });
    await see({ ...PAGE, type: 'add_to_cart', path: '/cart', cartId: CART });
    await see({ ...PAGE, campaign: { clickFrom: 'google' } });

    expect(events.map(({ source }) => source)).toEqual([
      'direct',
      ...Array.from({ length: 5 }, () => 'instagram'),
      'google',
    ]);
    expect(new Set(events.map(({ sessionId }) => sessionId)).size).toBe(3);
    expect(noted).toMatchObject([{ source: 'instagram', campaign: 'autumn' }]);
  });

  it('counts a cart and a checkout only within a visit, and tells the cart its source', async () => {
    const { see, events, noted } = recording();
    const added: VisitEvent = { ...PAGE, type: 'add_to_cart', path: '/cart', cartId: CART };
    expect(await see(added)).toBeNull();
    expect(events).toEqual([]);

    await see({ ...PAGE, referrer: 'https://t.me/lamps' });
    await see(added);
    expect(events.map(({ type }) => type)).toEqual(['page_view', 'add_to_cart']);
    expect(noted).toEqual([
      {
        cartId: CART,
        source: 'telegram',
        medium: 'social',
        campaign: null,
        sessionId: events[0]?.sessionId,
      },
    ]);
  });

  it('counts no crawler, and nobody who does not want to be', async () => {
    const { see, record, events } = recording();
    expect(await see(PAGE, { ...VISITOR, userAgent: 'Googlebot/2.1' })).toBeNull();
    await see(PAGE);
    await record.forget(VISITOR);
    expect(await see({ ...PAGE, type: 'checkout_started', cartId: CART })).toBeNull();
    expect(events).toHaveLength(1);
  });

  it('ends a visit with the order that was made of its cart', async () => {
    const { purchases, events } = recording();
    const attribution = { source: 'x', medium: 'social', campaign: null, sessionId: STORE };
    const placed = { cartId: CART, attribution, test: false, placedAt: NOW };

    expect(await purchases.execute(ORDER, placed)).toBe(true);
    expect(events).toMatchObject([
      { type: 'purchase', orderId: ORDER, sessionId: STORE, source: 'x', visitorId: null },
    ]);
    expect(await purchases.execute(ORDER, { ...placed, attribution: null })).toBe(false);
    expect(await purchases.execute(ORDER, { ...placed, test: true })).toBe(false);
    expect(events).toHaveLength(1);
  });
});
