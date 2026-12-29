import { money, type Uuid, unwrap } from '@sb/core';
import { beforeEach, describe, expect, it } from 'vitest';

import type { Basket } from '../domain/discount.ts';
import { type DiscountTestbed, discountTestbed } from '../test-support/testbed.ts';

let bed: DiscountTestbed;
let discountId: Uuid;

const NEW = {
  code: '',
  uniqueCodes: true,
  title: 'Welcome',
  value: { kind: 'percentage', percentageBps: 1_000 },
  offer: null,
  target: { type: 'order' },
  eligibility: { type: 'everyone' },
  minSubtotalAmount: null,
  minQuantity: null,
  usageLimit: null,
  usageLimitPerCustomer: null,
  endsAt: null,
  enabled: true,
  priority: 0,
  combinesWith: [],
} as const;

const basket = (): Basket => ({
  cartId: bed.ids.next(),
  customerId: null,
  email: null,
  currency: 'EUR',
  lines: [
    { id: bed.ids.next(), productId: bed.ids.next(), quantity: 1, unitPrice: money(4_000, 'EUR') },
  ],
});

const codesOf = async (batchId: Uuid) =>
  unwrap(await bed.unique.codesOf(discountId, batchId)).map(({ code }) => code);

const claim = (code: string, by: Basket) =>
  bed.redemptions.claim([{ id: discountId, code, amount: money(400, 'EUR') }], by);

const refusedFor = (reason: string) => ({ ok: false, error: { meta: { reason } } });

beforeEach(async () => {
  bed = discountTestbed();
  discountId = unwrap(await bed.useCases.create(NEW)).discount.id;
});

describe('unique discount codes (DSC-007)', () => {
  it('are random, all different, and begin as asked', async () => {
    const batch = unwrap(await bed.unique.generate(discountId, { prefix: 'HELLO', quantity: 500 }));
    const codes = await codesOf(batch.id);
    expect(new Set(codes).size).toBe(500);
    for (const code of codes) expect(code).toMatch(/^HELLO-[2-9A-HJKMNP-Z]{10}$/);
    expect(unwrap(await bed.unique.batches(discountId))).toMatchObject([{ codes: 500, used: 0 }]);
  });

  it('give the discount under the code that was entered, in any case', async () => {
    const batch = unwrap(await bed.unique.generate(discountId, { prefix: '', quantity: 1 }));
    const [code = ''] = await codesOf(batch.id);
    const cart = basket();
    expect(await bed.cart.check(code.toLowerCase(), cart)).toEqual({ ok: true, value: code });
    const [evaluated] = await bed.cart.evaluate([code], cart);
    expect(evaluated).toMatchObject({ code, title: 'Welcome', refusal: null, pricing: { code } });
  });

  it('work for one cart, and again once that cart gave the code back', async () => {
    const batch = unwrap(await bed.unique.generate(discountId, { prefix: '', quantity: 2 }));
    const [first = '', second = ''] = await codesOf(batch.id);
    const [mine, other] = [basket(), basket()];
    expect(await claim(first, mine)).toMatchObject({ ok: true });
    // The same cart, paying once more.
    expect(await claim(first, mine)).toMatchObject({ ok: true });
    expect(await claim(first, other)).toMatchObject(refusedFor('usage_limit_reached'));
    expect(await bed.cart.check(first, other)).toMatchObject(refusedFor('usage_limit_reached'));
    expect(await bed.redemptions.offered(first)).toBeNull();
    expect(await claim(second, other)).toMatchObject({ ok: true });

    await bed.redemptions.release(mine.cartId);
    expect(await claim(first, basket())).toMatchObject({ ok: true });
  });

  it('are no automatic discount, and need a claim that names one of them', async () => {
    expect(await bed.cart.evaluate([], basket())).toEqual([]);
    expect(await claim('MADE-UP', basket())).toMatchObject(refusedFor('not_found'));
  });

  it('stop working when they are withdrawn, but for those used', async () => {
    const batch = unwrap(await bed.unique.generate(discountId, { prefix: '', quantity: 3 }));
    const [used = '', left = ''] = await codesOf(batch.id);
    await claim(used, basket());
    unwrap(await bed.unique.withdraw(discountId, batch.id));
    expect(await codesOf(batch.id)).toEqual([used]);
    expect(await bed.cart.check(left, basket())).toMatchObject(refusedFor('not_found'));
  });

  it('are made only for a discount that has them, and only so many', async () => {
    const own = unwrap(await bed.useCases.create({ ...NEW, code: 'TEN', uniqueCodes: false }));
    const ask = { prefix: '', quantity: 5_000 };
    expect(await bed.unique.generate(own.discount.id, ask)).toMatchObject(
      refusedFor('not_unique_codes'),
    );
    expect(await bed.useCases.create({ ...NEW, code: 'TEN' })).toMatchObject({
      error: { issues: [{ path: 'code', code: 'not_supported' }] },
    });
    for (let batch = 0; batch < 20; batch += 1) unwrap(await bed.unique.generate(discountId, ask));
    expect(await bed.unique.generate(discountId, { ...ask, quantity: 1 })).toMatchObject(
      refusedFor('too_many_codes'),
    );
  });
});
