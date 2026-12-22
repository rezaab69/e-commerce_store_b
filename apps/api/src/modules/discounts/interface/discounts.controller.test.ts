// The discount routes over memory: what they answer, against the contracts. The same routes over
// HTTP and PostgreSQL are in discounts.int.test.ts.
import { createDiscount, Discount } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { discountTestbed } from '../test-support/testbed.ts';
import { DiscountsController } from './discounts.controller.ts';

const input = (parts: object) => parts as never;
const STORE = { storeId: 'store' } as never;
const MISSING = 'disc_01h455vb4pex5vsknk084sn02q';

function setup() {
  const bed = discountTestbed();
  const stores = { currencyOf: () => Promise.resolve('EUR') } as never;
  const routes = new DiscountsController(bed.useCases, stores);
  const create = (body: object) =>
    routes.create(STORE, input({ body: createDiscount.body.parse(body) }));
  return { bed, routes, create };
}

const TEN = { code: 'TEN', value: { kind: 'percentage', percentageBps: 1_000 } };

describe('the discount routes', () => {
  it('answer a discount as its contract says, with every kind and target', async () => {
    const { bed, create, routes } = setup();
    const [mug, summer] = [bed.ids.next(), bed.ids.next()];
    bed.products.set(mug, 'Mug');
    bed.collections.set(summer, 'Summer');
    const product = encodeTypeId(ID_PREFIXES.product, mug);
    const collection = encodeTypeId(ID_PREFIXES.collection, summer);
    const fixed = await create({
      code: 'FIVE',
      title: 'Five off',
      value: { kind: 'fixed_amount', amount: { amount: 500 } },
      target: { type: 'products', ids: [product] },
      minSubtotal: { amount: 2_000 },
      minQuantity: 2,
      usageLimit: 100,
      usageLimitPerCustomer: 1,
      startsAt: '2027-01-01T00:00:00.000Z',
      endsAt: '2027-02-01T00:00:00.000Z',
    });
    expect(Discount.parse(fixed)).toEqual(fixed);
    expect(fixed).toMatchObject({
      state: 'scheduled',
      currency: 'EUR',
      target: { type: 'products', items: [{ id: product, title: 'Mug' }] },
      minSubtotal: { amount: 2_000 },
      endsAt: '2027-02-01T00:00:00.000Z',
    });
    const percentage = await create({ ...TEN, target: { type: 'collections', ids: [collection] } });
    bed.collections.delete(summer);
    await expect(
      routes.get(STORE, input({ params: { discountId: percentage.id } })),
    ).resolves.toMatchObject({
      target: { type: 'collections', items: [{ id: collection, title: null }] },
    });
    const free = await create({ code: 'FREE', value: { kind: 'free_shipping' } });
    expect(Discount.parse(free)).toEqual(free);
  });

  it('list a page at a time, by state', async () => {
    const { bed, create, routes } = setup();
    for (const code of ['A', 'B', 'C']) {
      await create({ ...TEN, code, enabled: code !== 'B' });
      bed.clock.advance(1_000);
    }
    const sort = { field: 'createdAt', direction: 'desc' };
    const list = (query: object) => routes.list(STORE, input({ query: { sort, ...query } }));
    const first = await list({ limit: 2 });
    expect(first.data.map(({ code }) => code)).toEqual(['C', 'B']);
    const next = await list({ limit: 2, cursor: first.page.nextCursor });
    expect(next).toMatchObject({ data: [{ code: 'A' }], page: { hasMore: false } });
    const disabled = await list({ limit: 2, state: 'disabled' });
    expect(disabled.data.map(({ code }) => code)).toEqual(['B']);
  });

  it('change only what a request names, at the version it read', async () => {
    const { create, routes } = setup();
    const { id } = await create({ ...TEN, minSubtotal: { amount: 1_000 } });
    const change = (expectedVersion: number, body: object) =>
      routes.update(STORE, input({ params: { discountId: id }, body, expectedVersion }));
    await expect(change(1, { title: 'Winter' })).resolves.toMatchObject({
      title: 'Winter',
      minSubtotal: { amount: 1_000 },
      version: 2,
    });
    const all = {
      code: 'NINE',
      value: { kind: 'fixed_amount', amount: { amount: 900 } },
      target: { type: 'order' },
      minSubtotal: null,
      minQuantity: 3,
      usageLimit: 5,
      usageLimitPerCustomer: 2,
      startsAt: '2026-12-01T00:00:00.000Z',
      endsAt: '2026-12-31T00:00:00.000Z',
      enabled: false,
    };
    await expect(change(2, all)).resolves.toMatchObject({ ...all, title: 'Winter', version: 3 });
    await expect(change(3, { endsAt: null })).resolves.toMatchObject({ endsAt: null });
    await expect(change(1, {})).rejects.toThrow();
    const remove = (expectedVersion: number) =>
      routes.delete(STORE, input({ params: { discountId: id }, expectedVersion }));
    await expect(remove(1)).rejects.toThrow();
    await remove(4);
    await expect(routes.get(STORE, input({ params: { discountId: id } }))).rejects.toThrow(
      'Discount',
    );
    await expect(routes.get(STORE, input({ params: { discountId: MISSING } }))).rejects.toThrow(
      'Discount',
    );
  });
});
