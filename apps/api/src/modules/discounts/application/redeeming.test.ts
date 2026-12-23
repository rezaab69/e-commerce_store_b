import { money } from '@sb/core';
import { calculateTotals } from '@sb/pricing';
import { describe, expect, it } from 'vitest';

import type { Basket, Discount } from '../domain/discount.ts';
import { type DiscountTestbed, discountTestbed } from '../test-support/testbed.ts';

async function addDiscount(bed: DiscountTestbed, fields: Partial<Discount>): Promise<Discount> {
  const now = bed.clock.now();
  const discount: Discount = {
    id: bed.ids.next(),
    code: 'TEN',
    title: '',
    value: { kind: 'percentage', percentageBps: 1_000 },
    target: { type: 'order' },
    minSubtotalAmount: null,
    minQuantity: null,
    usageLimit: null,
    usageLimitPerCustomer: null,
    startsAt: now,
    endsAt: null,
    enabled: true,
    usedCount: 0,
    version: 1,
    createdAt: now,
    updatedAt: now,
    ...fields,
  };
  await bed.repository.insert(discount);
  return discount;
}

/** A basket of one line of 40.00 and one of 10.00. */
function basketOf(bed: DiscountTestbed, who: Partial<Basket> = {}): Basket {
  const line = (amount: number) => ({
    id: bed.ids.next(),
    productId: bed.ids.next(),
    quantity: 1,
    unitPrice: money(amount, 'EUR'),
  });
  return {
    cartId: bed.ids.next(),
    customerId: null,
    email: null,
    currency: 'EUR',
    lines: [line(4_000), line(1_000)],
    ...who,
  };
}

const refusedFor = (reason: string) => ({
  ok: false,
  error: { code: 'discount_not_applicable', meta: { reason } },
});

describe('a cart’s codes', () => {
  it.each([
    ['a percentage', { value: { kind: 'percentage', percentageBps: 1_000 } }, 500],
    ['a fixed amount', { value: { kind: 'fixed_amount', amount: 700 } }, 700],
    ['free shipping', { value: { kind: 'free_shipping' } }, 490],
  ] as const)('become what the totals engine takes: %s', async (_, fields, off) => {
    const bed = discountTestbed();
    const discount = await addDiscount(bed, { ...fields, title: 'Winter' });
    const basket = basketOf(bed);
    const [evaluated] = await bed.cart.evaluate(['ten'], basket);
    expect(evaluated).toMatchObject({
      code: 'TEN',
      title: 'Winter',
      kind: discount.value.kind,
      refusal: null,
    });
    const totals = calculateTotals({
      currency: 'EUR',
      lines: basket.lines.map((line) => ({ ...line, taxable: true })),
      discounts: evaluated?.pricing ? [evaluated.pricing] : [],
      shipping: { title: 'Post', code: 'post', amount: money(490, 'EUR') },
      tax: { pricesIncludeTax: false, taxShipping: false, rates: [] },
    });
    expect(totals).toMatchObject({
      value: { discountTotal: money(off, 'EUR'), discounts: [{ code: 'TEN', title: 'Winter' }] },
    });
  });

  it('take a targeted amount off its own lines only, and never more than they cost', async () => {
    const bed = discountTestbed();
    const basket = basketOf(bed);
    const [, mug] = basket.lines;
    if (mug === undefined) throw new Error('no mug');
    const summer = bed.ids.next();
    bed.memberships.set(mug.productId, new Set([summer]));
    await addDiscount(bed, {
      value: { kind: 'fixed_amount', amount: 9_999 },
      target: { type: 'collections', ids: [summer] },
    });
    const [evaluated] = await bed.cart.evaluate(['TEN'], basket);
    expect(evaluated?.pricing).toMatchObject({ title: 'TEN', target: { lineIds: [mug.id] } });
  });

  it('say why they do not apply', async () => {
    const bed = discountTestbed();
    await addDiscount(bed, { minSubtotalAmount: 5_001 });
    const [low, gone] = await bed.cart.evaluate(['TEN', 'Gone'], basketOf(bed));
    expect(low).toMatchObject({
      pricing: null,
      refusal: { reason: 'minimum_subtotal', minimum: money(5_001, 'EUR') },
    });
    expect(gone).toEqual({
      code: 'Gone',
      title: '',
      kind: null,
      pricing: null,
      refusal: { reason: 'not_found' },
    });
  });

  it('are checked before the cart takes one, which it then writes as the merchant does', async () => {
    const bed = discountTestbed();
    await addDiscount(bed, { code: 'Ten' });
    await expect(bed.cart.check('TEN', basketOf(bed))).resolves.toEqual({ ok: true, value: 'Ten' });
    await expect(bed.cart.check('nine', basketOf(bed))).resolves.toMatchObject(
      refusedFor('not_found'),
    );
  });
});

describe('claiming a use (P4.5.3)', () => {
  const OFF = money(500, 'EUR');

  it('counts it, stops at the limit, and gives it back on release', async () => {
    const bed = discountTestbed();
    const { id } = await addDiscount(bed, { usageLimit: 1 });
    const [first, second] = [basketOf(bed), basketOf(bed)];
    await expect(bed.redemptions.claim('ten', first, OFF)).resolves.toEqual({
      ok: true,
      value: id,
    });
    await expect(bed.redemptions.claim('ten', second, OFF)).resolves.toMatchObject(
      refusedFor('usage_limit_reached'),
    );
    await bed.redemptions.release(second.cartId);
    expect(bed.repository.stored.get(id)?.usedCount).toBe(1);
    await bed.redemptions.release(first.cartId);
    expect(bed.repository.stored.get(id)?.usedCount).toBe(0);
    await expect(bed.redemptions.claim('ten', second, OFF)).resolves.toMatchObject({ ok: true });
  });

  it('is kept for good once an order has it', async () => {
    const bed = discountTestbed();
    const { id } = await addDiscount(bed, { usageLimit: 1 });
    const { cartId } = basketOf(bed);
    const orderId = bed.ids.next();
    await bed.redemptions.claim('TEN', { ...basketOf(bed), cartId }, OFF);

    await bed.redemptions.assignOrder(cartId, orderId, null);
    await bed.redemptions.release(cartId);

    expect(bed.repository.stored.get(id)?.usedCount).toBe(1);
    expect([...bed.repository.redemptions.values()]).toMatchObject([{ orderId }]);
  });

  it('is one use however often a cart claims it, and never stands in its own way', async () => {
    const bed = discountTestbed();
    const { id } = await addDiscount(bed, { usageLimit: 1, usageLimitPerCustomer: 1 });
    const basket = basketOf(bed, { email: 'ada@example.com' });
    await bed.redemptions.claim('TEN', basket, OFF);
    await bed.redemptions.claim('TEN', basket, money(450, 'EUR'));
    expect(bed.repository.stored.get(id)?.usedCount).toBe(1);
    expect([...bed.repository.redemptions.values()]).toMatchObject([
      { discountId: id, amount: 450, email: 'ada@example.com' },
    ]);
    const [evaluated] = await bed.cart.evaluate(['TEN'], basket);
    expect(evaluated?.refusal).toBeNull();
  });

  it('counts a customer by account and by email', async () => {
    const bed = discountTestbed();
    await addDiscount(bed, { usageLimitPerCustomer: 1 });
    const customerId = bed.ids.next();
    const email = 'ada@example.com';
    await bed.redemptions.claim('TEN', basketOf(bed, { customerId, email }), OFF);
    for (const who of [{ customerId }, { email }]) {
      await expect(bed.redemptions.claim('TEN', basketOf(bed, who), OFF)).resolves.toMatchObject(
        refusedFor('customer_limit_reached'),
      );
    }
    await expect(
      bed.redemptions.claim('TEN', basketOf(bed, { email: 'eva@example.com' }), OFF),
    ).resolves.toMatchObject({ ok: true });
  });

  it('checks every condition again', async () => {
    const bed = discountTestbed();
    const discount = await addDiscount(bed, {});
    await bed.repository.update({ ...discount, enabled: false });
    await expect(bed.redemptions.claim('TEN', basketOf(bed), OFF)).resolves.toMatchObject(
      refusedFor('not_active'),
    );
    await expect(bed.redemptions.claim('NONE', basketOf(bed), OFF)).resolves.toMatchObject(
      refusedFor('not_found'),
    );
    expect(bed.repository.redemptions.size).toBe(0);
  });

  it('is refused when the conditional count finds the limit reached', async () => {
    const bed = discountTestbed();
    await addDiscount(bed, {});
    bed.repository.take = () => Promise.resolve(false);
    await expect(bed.redemptions.claim('TEN', basketOf(bed), OFF)).resolves.toMatchObject(
      refusedFor('usage_limit_reached'),
    );
  });
});
