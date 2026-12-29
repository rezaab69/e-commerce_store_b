import { money, type Money } from '@sb/core';
import { calculateTotals } from '@sb/pricing';
import { describe, expect, it } from 'vitest';

import type { Basket, Discount } from '../domain/discount.ts';
import { type DiscountTestbed, discountTestbed } from '../test-support/testbed.ts';

async function addDiscount(bed: DiscountTestbed, fields: Partial<Discount>): Promise<Discount> {
  const now = bed.clock.now();
  const discount: Discount = {
    id: bed.ids.next(),
    code: 'TEN',
    uniqueCodes: false,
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
    priority: 0,
    combinesWith: [],
    eligibility: { type: 'everyone' },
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
      id: null,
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

/** A claim of the discount with this code, as the cart names it: by its identifier. */
async function claim(bed: DiscountTestbed, code: string, basket: Basket, amount: Money) {
  const discount = await bed.repository.findByCode(code);
  return bed.redemptions.claim([{ id: discount?.id ?? bed.ids.next(), code, amount }], basket);
}

describe('claiming a use (P4.5.3)', () => {
  const OFF = money(500, 'EUR');

  it('counts it, stops at the limit, and gives it back on release', async () => {
    const bed = discountTestbed();
    const { id } = await addDiscount(bed, { usageLimit: 1 });
    const [first, second] = [basketOf(bed), basketOf(bed)];
    await expect(claim(bed, 'ten', first, OFF)).resolves.toEqual({ ok: true, value: null });
    await expect(claim(bed, 'ten', second, OFF)).resolves.toMatchObject(
      refusedFor('usage_limit_reached'),
    );
    await bed.redemptions.release(second.cartId);
    expect(bed.repository.stored.get(id)?.usedCount).toBe(1);
    await bed.redemptions.release(first.cartId);
    expect(bed.repository.stored.get(id)?.usedCount).toBe(0);
    await expect(claim(bed, 'ten', second, OFF)).resolves.toMatchObject({ ok: true });
  });

  it('is kept for good once an order has it', async () => {
    const bed = discountTestbed();
    const { id } = await addDiscount(bed, { usageLimit: 1 });
    const { cartId } = basketOf(bed);
    const orderId = bed.ids.next();
    await claim(bed, 'TEN', { ...basketOf(bed), cartId }, OFF);

    await bed.redemptions.assignOrder(cartId, orderId, null);
    await bed.redemptions.release(cartId);

    expect(bed.repository.stored.get(id)?.usedCount).toBe(1);
    expect([...bed.repository.redemptions.values()]).toMatchObject([{ orderId }]);
  });

  it('is one use however often a cart claims it, and never stands in its own way', async () => {
    const bed = discountTestbed();
    const { id } = await addDiscount(bed, { usageLimit: 1, usageLimitPerCustomer: 1 });
    const basket = basketOf(bed, { email: 'ada@example.com' });
    await claim(bed, 'TEN', basket, OFF);
    await claim(bed, 'TEN', basket, money(450, 'EUR'));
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
    await claim(bed, 'TEN', basketOf(bed, { customerId, email }), OFF);
    for (const who of [{ customerId }, { email }]) {
      await expect(claim(bed, 'TEN', basketOf(bed, who), OFF)).resolves.toMatchObject(
        refusedFor('customer_limit_reached'),
      );
    }
    await expect(
      claim(bed, 'TEN', basketOf(bed, { email: 'eva@example.com' }), OFF),
    ).resolves.toMatchObject({ ok: true });
  });

  it('checks every condition again', async () => {
    const bed = discountTestbed();
    const discount = await addDiscount(bed, {});
    await bed.repository.update({ ...discount, enabled: false });
    await expect(claim(bed, 'TEN', basketOf(bed), OFF)).resolves.toMatchObject(
      refusedFor('not_active'),
    );
    await expect(claim(bed, 'NONE', basketOf(bed), OFF)).resolves.toMatchObject(
      refusedFor('not_found'),
    );
    expect(bed.repository.redemptions.size).toBe(0);
  });

  it('is refused when the conditional count finds the limit reached', async () => {
    const bed = discountTestbed();
    await addDiscount(bed, {});
    bed.repository.take = () => Promise.resolve(false);
    await expect(claim(bed, 'TEN', basketOf(bed), OFF)).resolves.toMatchObject(
      refusedFor('usage_limit_reached'),
    );
  });
});

describe('automatic discounts (DSC-003, DSC-005)', () => {
  const sale = (fields: Partial<Discount>): Partial<Discount> => ({
    code: '',
    title: 'Sale',
    combinesWith: [],
    ...fields,
  });
  const namesOf = async (bed: DiscountTestbed, codes: readonly string[], basket: Basket) =>
    (await bed.cart.evaluate(codes, basket)).map(({ code, title, refusal }) => [
      code ?? title,
      refusal?.reason ?? null,
    ]);

  it('apply without a code, the lowest priority number first, and leave out what does not combine', async () => {
    const bed = discountTestbed();
    await addDiscount(bed, sale({ title: 'Second', priority: 2 }));
    await addDiscount(bed, sale({ title: 'First', priority: 1 }));
    expect(await namesOf(bed, [], basketOf(bed))).toEqual([['First', null]]);
    // An empty cart, and one the discount is not for yet, have none.
    expect(await namesOf(bed, [], basketOf(bed, { lines: [] }))).toEqual([]);
    const { id } = await addDiscount(bed, sale({ title: 'Later', priority: 0, minQuantity: 9 }));
    expect(await namesOf(bed, [], basketOf(bed))).toEqual([['First', null]]);
    bed.repository.stored.delete(id);
  });

  it('combine when each allows the class of the other, after the code', async () => {
    const bed = discountTestbed();
    const basket = basketOf(bed);
    const [lamp] = basket.lines;
    if (lamp === undefined) throw new Error('no lamp');
    await addDiscount(bed, { combinesWith: ['shipping'] });
    await addDiscount(
      bed,
      sale({
        title: 'Lamps',
        target: { type: 'products', ids: [lamp.productId] },
        combinesWith: ['order', 'shipping'],
      }),
    );
    await addDiscount(
      bed,
      sale({ title: 'Post', value: { kind: 'free_shipping' }, combinesWith: ['order', 'product'] }),
    );
    // The code is on the order and lets only shipping beside it.
    expect(await namesOf(bed, ['TEN'], basket)).toEqual([
      ['TEN', null],
      ['Post', null],
    ]);
    expect(await namesOf(bed, [], basket)).toEqual([
      ['Lamps', null],
      ['Post', null],
    ]);
  });

  it('say of a code changed since that it no longer combines with the one before it', async () => {
    const bed = discountTestbed();
    await addDiscount(bed, {});
    await addDiscount(bed, { code: 'FIVE' });
    expect(await namesOf(bed, ['TEN', 'FIVE'], basketOf(bed))).toEqual([
      ['TEN', null],
      ['FIVE', 'not_combinable'],
    ]);
  });

  it('are claimed together, in the order of their identifiers', async () => {
    const bed = discountTestbed();
    const first = await addDiscount(bed, sale({ title: 'A' }));
    const second = await addDiscount(bed, sale({ title: 'B', usageLimit: 1 }));
    const amount = money(100, 'EUR');
    const claims = [second, first].map(({ id }) => ({ id, code: null, amount }));
    expect(await bed.redemptions.claim(claims, basketOf(bed))).toEqual({ ok: true, value: null });
    expect(await bed.redemptions.claim(claims, basketOf(bed))).toMatchObject(
      refusedFor('usage_limit_reached'),
    );
  });

  it('are for some customers only, who have to sign in', async () => {
    const bed = discountTestbed();
    const [segment, customerId, other] = [bed.ids.next(), bed.ids.next(), bed.ids.next()];
    bed.inSegments.set(customerId, new Set([segment]));
    await addDiscount(bed, { code: 'VIP', eligibility: { type: 'segments', ids: [segment] } });
    await addDiscount(bed, { code: 'ADA', eligibility: { type: 'customers', ids: [customerId] } });
    for (const code of ['VIP', 'ADA']) {
      expect(await namesOf(bed, [code], basketOf(bed, { customerId }))).toEqual([[code, null]]);
      // An email alone proves nobody, so it neither qualifies nor tells whose it is.
      expect(await namesOf(bed, [code], basketOf(bed, { email: 'ada@example.com' }))).toEqual([
        [code, 'sign_in_needed'],
      ]);
      expect(await namesOf(bed, [code], basketOf(bed, { customerId: other }))).toEqual([
        [code, 'not_eligible'],
      ]);
    }
  });
});

describe('buy X, get Y (DSC-004)', () => {
  it('needs a whole set, and becomes what the totals engine takes', async () => {
    const bed = discountTestbed();
    const basket = basketOf(bed);
    const [lamp, mug] = basket.lines;
    if (lamp === undefined || mug === undefined) throw new Error('no lines');
    const mugs = bed.ids.next();
    bed.memberships.set(mug.productId, new Set([mugs]));
    await addDiscount(bed, {
      value: {
        kind: 'buy_x_get_y',
        buyQuantity: 1,
        getQuantity: 1,
        get: { type: 'collections', ids: [mugs] },
        percentageBps: 10_000,
        maxUsesPerOrder: 1,
      },
      target: { type: 'products', ids: [lamp.productId] },
    });
    const [offer] = await bed.cart.evaluate(['TEN'], basket);
    expect(offer?.pricing).toEqual({
      id: offer?.id,
      code: 'TEN',
      title: 'TEN',
      kind: 'buy_x_get_y',
      percentageBps: 10_000,
      buy: { lineIds: [lamp.id] },
      buyQuantity: 1,
      get: { lineIds: [mug.id] },
      getQuantity: 1,
      maxApplications: 1,
    });
    const [short] = await bed.cart.evaluate(['TEN'], { ...basket, lines: [lamp] });
    expect(short?.refusal).toEqual({ reason: 'items_missing' });
  });
});
