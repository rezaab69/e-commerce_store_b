import { describe, expect, it } from 'vitest';

import { discountTestbed } from '../test-support/testbed.ts';
import type { NewDiscount } from './discounts.ts';

const TEN_PERCENT: NewDiscount = {
  code: 'Ten',
  uniqueCodes: false,
  title: '',
  value: { kind: 'percentage', percentageBps: 1_000 },
  offer: null,
  target: { type: 'order' },
  minSubtotalAmount: null,
  minQuantity: null,
  usageLimit: null,
  usageLimitPerCustomer: null,
  endsAt: null,
  enabled: true,
  priority: 0,
  combinesWith: [],
  eligibility: { type: 'everyone' },
};

function value<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!result.ok) throw new Error(`Expected success, got ${JSON.stringify(result.error)}`);
  return result.value;
}

describe('a merchant’s discounts', () => {
  it('start now unless told otherwise', async () => {
    const { useCases, clock } = discountTestbed();
    const { discount, state } = value(await useCases.create(TEN_PERCENT));
    expect(state).toBe('active');
    expect(discount).toMatchObject({ startsAt: clock.now(), usedCount: 0, version: 1 });
    const startsAt = new Date('2027-01-01T00:00:00.000Z');
    const later = value(await useCases.create({ ...TEN_PERCENT, code: 'later', startsAt }));
    expect(later.state).toBe('scheduled');
  });

  it('have one code each, whatever its case', async () => {
    const { useCases } = discountTestbed();
    await useCases.create(TEN_PERCENT);
    const taken = { error: { code: 'conflict', issues: [{ path: 'code', code: 'taken' }] } };
    expect(await useCases.create({ ...TEN_PERCENT, code: 'TEN' })).toMatchObject(taken);
    const other = value(await useCases.create({ ...TEN_PERCENT, code: 'other' }));
    expect(await useCases.update(other.discount.id, 1, { code: 'tEN' })).toMatchObject(taken);
    // Its own code in another case is not taken.
    const [first] = await useCases.list({
      limit: 1,
      sort: { field: 'createdAt', direction: 'asc' },
      after: null,
      search: 'ten',
      state: null,
      automatic: null,
    });
    if (first === undefined) throw new Error('not listed');
    const { id } = first.discount;
    expect(value(await useCases.update(id, 1, { code: 'TEN' }))).toMatchObject({
      kind: 'updated',
      view: { discount: { code: 'TEN', version: 2 } },
    });
  });

  it('name products and collections that exist, with their titles', async () => {
    const { useCases, ids, products, collections } = discountTestbed();
    const [mug, gone, summer] = [ids.next(), ids.next(), ids.next()];
    products.set(mug, 'Mug');
    collections.set(summer, 'Summer');
    const target = { type: 'products', ids: [mug, gone] } as const;
    expect(await useCases.create({ ...TEN_PERCENT, target })).toMatchObject({
      error: { issues: [{ path: 'target.ids[1]', code: 'not_found' }] },
    });
    products.set(gone, 'Lamp');
    const created = value(await useCases.create({ ...TEN_PERCENT, target }));
    expect([...created.titles.values()]).toEqual(['Mug', 'Lamp']);

    // One deleted since stays until the merchant takes it out, and does not stand in the way.
    products.delete(gone);
    const changed = await useCases.update(created.discount.id, 1, { title: 'Mugs', target });
    expect(value(changed)).toMatchObject({ view: { discount: { title: 'Mugs' } } });
    const collection = { type: 'collections', ids: [summer] } as const;
    const moved = await useCases.update(created.discount.id, 2, { target: collection });
    expect(value(moved)).toMatchObject({ view: { titles: new Map([[summer, 'Summer']]) } });
    expect(
      await useCases.update(created.discount.id, 3, {
        target: { type: 'collections', ids: [mug] },
      }),
    ).toMatchObject({ error: { issues: [{ path: 'target.ids[0]' }] } });
  });

  it('are checked as a whole when a part changes', async () => {
    const { useCases, ids, products } = discountTestbed();
    const mug = ids.next();
    products.set(mug, 'Mug');
    const { discount } = value(
      await useCases.create({ ...TEN_PERCENT, target: { type: 'products', ids: [mug] } }),
    );
    expect(
      await useCases.update(discount.id, 1, {
        value: { kind: 'free_shipping' },
        endsAt: discount.startsAt,
      }),
    ).toMatchObject({
      error: { issues: [{ code: 'not_supported' }, { code: 'invalid_range' }] },
    });
  });

  it('are changed and deleted only at the version the caller read', async () => {
    const { useCases, ids } = discountTestbed();
    const { discount } = value(await useCases.create(TEN_PERCENT));
    value(await useCases.update(discount.id, 1, { enabled: false }));
    const conflict = { kind: 'conflict', current: { state: 'disabled' } };
    expect(value(await useCases.update(discount.id, 1, {}))).toMatchObject(conflict);
    expect(value(await useCases.delete(discount.id, 1))).toMatchObject(conflict);
    expect(value(await useCases.delete(discount.id, 2))).toEqual({ kind: 'deleted' });
    const missing = { error: { code: 'not_found' } };
    expect(await useCases.get(discount.id)).toMatchObject(missing);
    expect(await useCases.update(ids.next(), 1, {})).toMatchObject(missing);
    expect(await useCases.delete(ids.next(), 1)).toMatchObject(missing);
  });

  it('are kept once used', async () => {
    const { useCases, repository } = discountTestbed();
    const { discount } = value(await useCases.create(TEN_PERCENT));
    await repository.take(discount.id);
    expect(await useCases.delete(discount.id, 1)).toMatchObject({ error: { code: 'conflict' } });
    expect(value(await useCases.get(discount.id)).discount.usedCount).toBe(1);
  });

  it('are automatic without a code, need a title then, and are only so many', async () => {
    const { useCases } = discountTestbed();
    const automatic = { ...TEN_PERCENT, code: '', title: 'Sale' };
    expect(await useCases.create({ ...automatic, title: '' })).toMatchObject({
      error: { issues: [{ path: 'title', code: 'required' }] },
    });
    for (let made = 0; made < 25; made += 1) value(await useCases.create(automatic));
    expect(await useCases.create(automatic)).toMatchObject({
      error: { code: 'conflict', issues: [{ path: 'enabled', code: 'too_many' }] },
    });
    // One that is off, or has a code, is not tried with every cart.
    const off = value(await useCases.create({ ...automatic, enabled: false }));
    expect(await useCases.update(off.discount.id, 1, { enabled: true })).toMatchObject({
      error: { code: 'conflict' },
    });
    value(await useCases.create(TEN_PERCENT));
  });

  it('are automatic only when the plan includes it; those there stay and turn off', async () => {
    const { useCases, plan } = discountTestbed();
    const automatic = { ...TEN_PERCENT, code: '', title: 'Ten off' };
    const { id } = value(await useCases.create(automatic)).discount;
    plan.advanced = false;
    const refused = { error: { code: 'plan_limit_exceeded' } };

    expect(await useCases.create({ ...automatic, title: 'Another' })).toMatchObject(refused);
    expect(await useCases.create(TEN_PERCENT)).toMatchObject({ ok: true });
    expect(await useCases.update(id, 1, { title: 'Renamed' })).toMatchObject({ ok: true });
    expect(await useCases.update(id, 2, { enabled: false })).toMatchObject({ ok: true });
    expect(await useCases.update(id, 3, { enabled: true })).toMatchObject(refused);
  });

  it('name segments, customers and what is got that the store has', async () => {
    const { useCases, segments, customers, products, ids } = discountTestbed();
    const [vip, ada, mug] = [ids.next(), ids.next(), ids.next()];
    segments.set(vip, 'VIP');
    customers.set(ada, 'Ada');
    products.set(mug, 'Mug');
    const offer = (get: typeof mug) => ({
      buyQuantity: 2,
      getQuantity: 1,
      get: { type: 'products' as const, ids: [get] },
      maxUsesPerOrder: null,
    });
    const made = value(
      await useCases.create({
        ...TEN_PERCENT,
        offer: offer(mug),
        eligibility: { type: 'segments', ids: [vip] },
      }),
    );
    expect([...made.titles]).toEqual([
      [mug, 'Mug'],
      [vip, 'VIP'],
    ]);
    // The offer stays while the percentage changes, needs one, and goes when told to.
    const { id } = made.discount;
    const half = { kind: 'percentage' as const, percentageBps: 5_000 };
    expect(value(await useCases.update(id, 1, { value: half }))).toMatchObject({
      view: { discount: { value: { kind: 'buy_x_get_y', percentageBps: 5_000, buyQuantity: 2 } } },
    });
    expect(await useCases.update(id, 2, { value: { kind: 'free_shipping' } })).toMatchObject({
      error: { issues: [{ path: 'buyXGetY', code: 'not_supported' }] },
    });
    expect(value(await useCases.update(id, 2, { offer: null }))).toMatchObject({
      view: { discount: { value: half } },
    });
    const unknown = ids.next();
    expect(
      await useCases.create({
        ...TEN_PERCENT,
        code: 'other',
        offer: offer(unknown),
        eligibility: { type: 'customers', ids: [ada, unknown] },
      }),
    ).toMatchObject({
      error: { issues: [{ path: 'value.get.ids[0]' }, { path: 'eligibility.ids[1]' }] },
    });
  });
});
