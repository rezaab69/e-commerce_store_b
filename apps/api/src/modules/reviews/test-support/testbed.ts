// The reviews use cases over memory: an order of two products, whose token is `token`.
import { createUuidV7Generator, err, manualClock, notFoundError, ok, type Uuid } from '@sb/core';

import type { PlaceOrder } from '../../orders/index.ts';
import type { ReviewDependencies, ReviewRecord, TimePosition } from '../application/ports.ts';
import { Reviews } from '../application/reviews.ts';

type WholeOrder =
  Awaited<ReturnType<PlaceOrder['byToken']>> extends infer R
    ? R extends { readonly ok: true; readonly value: infer V }
      ? V
      : never
    : never;

// eslint-disable-next-line @typescript-eslint/explicit-module-boundary-types -- the bed's own shape
export function reviewsTestbed() {
  const clock = manualClock(new Date('2026-12-20T09:00:00.000Z'));
  const ids = createUuidV7Generator({ clock });
  const [orderId, lamp, shade] = [ids.next(), ids.next(), ids.next()];
  const rows = new Map<Uuid, ReviewRecord>();
  const asked = new Set<Uuid>();
  const recounted: Uuid[] = [];
  const changed: Uuid[] = [];
  const requested: Uuid[] = [];
  const settings: {
    requestEmails: boolean;
    requestAfterDays: number;
    moderation: 'all' | 'suspicious';
  } = { requestEmails: true, requestAfterDays: 14, moderation: 'suspicious' };
  const sent: TimePosition[] = [];
  const line = (productId: Uuid) => ({
    productId,
    title: 'Lamp',
    quantity: 1,
    fulfilled: 1,
    refunded: 0,
    requiresShipping: true,
    isCustom: false,
    imageId: null,
  });
  const whole = {
    order: { id: orderId, status: 'open', financialStatus: 'paid', test: false },
    lines: [line(lamp), line(shade)],
  };
  const deps: ReviewDependencies = {
    clock,
    ids,
    reviews: () => ({
      list: ({ status, productId, limit }) =>
        Promise.resolve(
          [...rows.values()]
            .filter((row) => status === undefined || row.status === status)
            .filter((row) => productId === undefined || row.productId === productId)
            .slice(0, limit),
        ),
      find: (id) => Promise.resolve(rows.get(id) ?? null),
      ofOrder: (id) => Promise.resolve([...rows.values()].filter((row) => row.orderId === id)),
      insert: (review) => {
        rows.set(review.id, review);
        return Promise.resolve(true);
      },
      update: (review) => {
        rows.set(review.id, review);
        return Promise.resolve();
      },
      delete: (id) => {
        rows.delete(id);
        return Promise.resolve();
      },
      recount: (productId) => {
        recounted.push(productId);
        return Promise.resolve();
      },
      ratingsOf: () => Promise.resolve(new Map()),
      noteRequest: (id) => {
        const isNew = !asked.has(id);
        asked.add(id);
        return Promise.resolve(isNew);
      },
    }),
    orders: {
      // Verified boundary of the test: the parts of an order that reviews read.
      byToken: (token) =>
        Promise.resolve(
          token === 'token' ? ok(whole as unknown as WholeOrder) : err(notFoundError('Order')),
        ),
      sentBetween: (from, to, limit) =>
        Promise.resolve(
          sent
            .filter(
              ({ at, id }) => at > from.at || (at.getTime() === from.at.getTime() && id > from.id),
            )
            .filter(({ at }) => at <= to)
            .slice(0, limit),
        ),
      names: (orderIds) => Promise.resolve(new Map(orderIds.map((id) => [id, '#1001']))),
    },
    products: {
      titles: (productIds) => Promise.resolve(new Map(productIds.map((id) => [id, 'Lamp']))),
    },
    images: () => Promise.resolve(new Map()),
    settings: () => Promise.resolve(settings),
    events: {
      changed: ({ productId }) => {
        changed.push(productId);
        return Promise.resolve();
      },
      requested: (id) => {
        requested.push(id);
        return Promise.resolve();
      },
    },
  };
  const reviews = new Reviews(deps);
  return {
    reviews,
    clock,
    ids,
    lamp,
    shade,
    orderId,
    rows,
    settings,
    sent,
    recounted,
    changed,
    requested,
  };
}
