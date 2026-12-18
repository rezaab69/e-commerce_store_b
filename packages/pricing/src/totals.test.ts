// Golden vectors of the totals engine (commerce flows §2, testing strategy §5.2): documented
// scenarios whose results were worked out by hand, in the comments beside them.
import { type CurrencyCode, err, money } from '@sb/core';
import { describe, expect, it } from 'vitest';

import {
  CALCULATION_VERSION,
  calculateTotals,
  type PricingDiscount,
  type PricingInput,
  type TotalsBreakdown,
} from './totals.ts';

const VAT_20 = [{ name: 'VAT', rate: '0.2' }];

function totalsOf(input: PricingInput): TotalsBreakdown {
  const result = calculateTotals(input);
  if (!result.ok) throw new Error(`Unexpected error: ${result.error}`);
  return result.value;
}

function amounts(currency: CurrencyCode, values: Readonly<Record<string, number>>) {
  return Object.fromEntries(
    Object.entries(values).map(([key, amount]) => [key, money(amount, currency)]),
  );
}

describe('the worked example (commerce flows §2.3)', () => {
  // Two lines — A: 2 × 19.99, B: 1 × 45.00 — a 10% order discount, shipping 5.00, 20% tax,
  // shipping taxable.
  const usd = (amount: number) => money(amount, 'USD');
  const example = (pricesIncludeTax: boolean): PricingInput => ({
    currency: 'USD',
    lines: [
      { id: 'A', unitPrice: usd(1999), quantity: 2, taxable: true },
      { id: 'B', unitPrice: usd(4500), quantity: 1, taxable: true },
    ],
    discounts: [
      {
        id: 'ten',
        code: 'TEN',
        title: '10% off',
        kind: 'percentage',
        percentageBps: 1000,
        target: 'order',
      },
    ],
    shipping: { title: 'Standard', code: 'standard', amount: usd(500) },
    tax: { pricesIncludeTax, taxShipping: true, rates: VAT_20 },
  });

  it('in a tax-exclusive store: 9778', () => {
    const totals = totalsOf(example(false));

    // Subtotals 3998 and 4500; 849.8 rounds to 850, allocated 399.906 → 400 and 450.094 → 450;
    // nets 3598 and 4050; tax 719.6 → 720, 810, and 100 on shipping.
    expect(totals).toMatchObject({
      calculationVersion: CALCULATION_VERSION,
      currency: 'USD',
      taxesIncluded: false,
      ...amounts('USD', {
        subtotal: 8498,
        discountTotal: 850,
        shippingTotal: 500,
        taxTotal: 1630,
        total: 9778,
      }),
    });
    expect(totals.lines).toEqual([
      {
        id: 'A',
        quantity: 2,
        unitPrice: usd(1999),
        ...amounts('USD', { subtotal: 3998, discount: 400, net: 3598, tax: 720, total: 4318 }),
        discountAllocations: [{ discountId: 'ten', amount: usd(400) }],
        taxLines: [{ name: 'VAT', rate: '0.200000', amount: usd(720) }],
      },
      {
        id: 'B',
        quantity: 1,
        unitPrice: usd(4500),
        ...amounts('USD', { subtotal: 4500, discount: 450, net: 4050, tax: 810, total: 4860 }),
        discountAllocations: [{ discountId: 'ten', amount: usd(450) }],
        taxLines: [{ name: 'VAT', rate: '0.200000', amount: usd(810) }],
      },
    ]);
    expect(totals.shipping).toEqual({
      title: 'Standard',
      code: 'standard',
      ...amounts('USD', { amount: 500, discount: 0, net: 500, tax: 100 }),
      taxLines: [{ name: 'VAT', rate: '0.200000', amount: usd(100) }],
    });
    expect(totals.discounts).toEqual([
      {
        id: 'ten',
        code: 'TEN',
        title: '10% off',
        kind: 'percentage',
        target: 'order',
        amount: usd(850),
      },
    ]);
    expect(totals.taxLines).toEqual([{ name: 'VAT', rate: '0.200000', amount: usd(1630) }]);
  });

  it('in a tax-inclusive store: 8148, with 1358 of tax contained in the prices', () => {
    const totals = totalsOf(example(true));

    // 3598 − round(2998.33) = 600; 4050 − 3375 = 675; 500 − round(416.67) = 83.
    expect(totals).toMatchObject({
      taxesIncluded: true,
      ...amounts('USD', {
        subtotal: 8498,
        discountTotal: 850,
        shippingTotal: 500,
        taxTotal: 1358,
        total: 8148,
      }),
    });
    expect(totals.lines.map(({ tax, total }) => [tax.amount, total.amount])).toEqual([
      [600, 3598],
      [675, 4050],
    ]);
    expect(totals.shipping?.tax).toEqual(usd(83));
  });
});

describe('more golden vectors', () => {
  it('rounds a targeted percentage per line, in a currency without decimals (JPY)', () => {
    const jpy = (amount: number) => money(amount, 'JPY');
    const totals = totalsOf({
      currency: 'JPY',
      lines: [
        { id: 'X', unitPrice: jpy(330), quantity: 1, taxable: true },
        { id: 'Y', unitPrice: jpy(330), quantity: 1, taxable: true },
        { id: 'Z', unitPrice: jpy(1000), quantity: 1, taxable: false },
      ],
      discounts: [
        {
          id: 'lanterns',
          code: null,
          title: 'Lanterns 15% off',
          kind: 'percentage',
          percentageBps: 1500,
          target: { lineIds: ['X', 'Y'] },
        },
      ],
      shipping: null,
      tax: {
        pricesIncludeTax: false,
        taxShipping: false,
        rates: [{ name: 'Consumption', rate: '0.1' }],
      },
    });

    // 49.5 rounds to 50 on each line: 100 in all, where 15% of 660 would round to 99. Nets 280,
    // 280 and 1000; tax 28 and 28, and none on the non-taxable Z.
    expect(
      totals.lines.map((line) => [line.discount.amount, line.net.amount, line.tax.amount]),
    ).toEqual([
      [50, 280, 28],
      [50, 280, 28],
      [0, 1000, 0],
    ]);
    expect(totals.lines[2]?.taxLines).toEqual([]);
    expect(totals.discounts[0]).toMatchObject({ target: 'line', amount: jpy(100) });
    expect(totals.shipping).toBeNull();
    expect(totals).toMatchObject(
      amounts('JPY', {
        subtotal: 1660,
        discountTotal: 100,
        shippingTotal: 0,
        taxTotal: 56,
        total: 1616,
      }),
    );
  });

  it('caps a fixed amount at the lines it targets, frees shipping, and splits inclusive rates (KWD)', () => {
    const kwd = (amount: number) => money(amount, 'KWD');
    const totals = totalsOf({
      currency: 'KWD',
      lines: [
        { id: 'P', unitPrice: kwd(1250), quantity: 3, taxable: true },
        { id: 'Q', unitPrice: kwd(2000), quantity: 1, taxable: true },
      ],
      discounts: [
        {
          id: 'five',
          code: 'FIVE',
          title: '5.000 off Q',
          kind: 'fixed_amount',
          amount: kwd(5000),
          target: { lineIds: ['Q'] },
        },
        { id: 'ship', code: 'SHIP', title: 'Free shipping', kind: 'free_shipping' },
      ],
      shipping: { title: 'Courier', code: 'courier', amount: kwd(1500) },
      tax: {
        pricesIncludeTax: true,
        taxShipping: true,
        rates: [
          { name: 'State', rate: '0.05' },
          { name: 'City', rate: '0.10' },
        ],
      },
    });

    // The 5.000 discount stops at Q's 2.000. P contains 3750 − round(3750 / 1.15 = 3260.87) = 489
    // of tax, split 1 : 2 between the rates: 163 and 326. Q and shipping are free: no tax.
    expect(totals.lines.map((line) => [line.net.amount, line.tax.amount])).toEqual([
      [3750, 489],
      [0, 0],
    ]);
    expect(totals.lines[0]?.taxLines).toEqual([
      { name: 'State', rate: '0.050000', amount: kwd(163) },
      { name: 'City', rate: '0.100000', amount: kwd(326) },
    ]);
    expect(totals.shipping).toMatchObject(
      amounts('KWD', { amount: 1500, discount: 1500, net: 0, tax: 0 }),
    );
    expect(totals.discounts.map(({ id, target, amount }) => [id, target, amount.amount])).toEqual([
      ['five', 'line', 2000],
      ['ship', 'shipping', 1500],
    ]);
    expect(totals.taxLines).toEqual([
      { name: 'State', rate: '0.050000', amount: kwd(163) },
      { name: 'City', rate: '0.100000', amount: kwd(326) },
    ]);
    expect(totals).toMatchObject(
      amounts('KWD', {
        subtotal: 5750,
        discountTotal: 3500,
        shippingTotal: 1500,
        taxTotal: 489,
        total: 3750,
      }),
    );
  });

  it('applies targeted discounts before order-level ones, whatever their order', () => {
    const usd = (amount: number) => money(amount, 'USD');
    const discounts: PricingDiscount[] = [
      {
        id: 'order',
        code: 'TENNER',
        title: '10.00 off',
        kind: 'fixed_amount',
        amount: usd(1000),
        target: 'order',
      },
      {
        id: 'half',
        code: 'HALF',
        title: 'Half off L1',
        kind: 'percentage',
        percentageBps: 5000,
        target: { lineIds: ['L1'] },
      },
    ];
    const totals = totalsOf({
      currency: 'USD',
      lines: [
        { id: 'L1', unitPrice: usd(1000), quantity: 1, taxable: true },
        { id: 'L2', unitPrice: usd(3000), quantity: 1, taxable: true },
      ],
      discounts,
      shipping: null,
      tax: {
        pricesIncludeTax: false,
        taxShipping: false,
        rates: [{ name: 'Sales tax', rate: '0.05' }],
      },
    });

    // Half off L1 first: 500 left on L1, 3000 on L2. Then 1000 across 500 : 3000 is 142.857 and
    // 857.143: L1 has the larger remainder and gets 143, L2 857. Nets 357 and 2143; tax 17.85 → 18
    // and 107.15 → 107.
    expect(totals.lines.map((line) => line.discountAllocations)).toEqual([
      [
        { discountId: 'half', amount: usd(500) },
        { discountId: 'order', amount: usd(143) },
      ],
      [{ discountId: 'order', amount: usd(857) }],
    ]);
    expect(totals.lines.map((line) => [line.net.amount, line.tax.amount])).toEqual([
      [357, 18],
      [2143, 107],
    ]);
    // The discounts are listed as they were given.
    expect(totals.discounts.map(({ id, target, amount }) => [id, target, amount.amount])).toEqual([
      ['order', 'order', 1000],
      ['half', 'line', 500],
    ]);
    expect(totals).toMatchObject(
      amounts('USD', { discountTotal: 1500, taxTotal: 125, total: 2625 }),
    );
  });

  it('records no share where a targeted percentage rounds to nothing', () => {
    // 1% of 40 is 0.4, which rounds to 0; 1% of 250 is 2.5, which rounds to 3.
    const totals = totalsOf({
      currency: 'USD',
      lines: [
        { id: 'small', unitPrice: money(40, 'USD'), quantity: 1, taxable: true },
        { id: 'large', unitPrice: money(250, 'USD'), quantity: 1, taxable: true },
      ],
      discounts: [
        {
          id: 'one',
          code: 'ONE',
          title: '1% off',
          kind: 'percentage',
          percentageBps: 100,
          target: { lineIds: ['small', 'large'] },
        },
      ],
      shipping: null,
      tax: { pricesIncludeTax: false, taxShipping: false, rates: [] },
    });
    expect(totals.lines.map((line) => line.discountAllocations)).toEqual([
      [],
      [{ discountId: 'one', amount: money(3, 'USD') }],
    ]);
    expect(totals.discountTotal).toEqual(money(3, 'USD'));
  });

  it('rounds tax half up at exactly one half', () => {
    // 12.5% of 4 is 0.5, which rounds up to 1.
    const totals = totalsOf({
      currency: 'EUR',
      lines: [{ id: 'one', unitPrice: money(4, 'EUR'), quantity: 1, taxable: true }],
      discounts: [],
      shipping: null,
      tax: { pricesIncludeTax: false, taxShipping: false, rates: [{ name: 'Tax', rate: '0.125' }] },
    });
    expect(totals.taxTotal).toEqual(money(1, 'EUR'));
    expect(totals.total).toEqual(money(5, 'EUR'));
  });

  it('prices shipping alone, untaxed when the store does not tax it', () => {
    const totals = totalsOf({
      currency: 'GBP',
      lines: [],
      discounts: [
        {
          id: 'pct',
          code: 'PCT',
          title: '20% off',
          kind: 'percentage',
          percentageBps: 2000,
          target: 'order',
        },
        {
          id: 'fix',
          code: 'FIX',
          title: '5 off',
          kind: 'fixed_amount',
          amount: money(500, 'GBP'),
          target: 'order',
        },
      ],
      shipping: { title: 'Post', code: 'post', amount: money(700, 'GBP') },
      tax: { pricesIncludeTax: false, taxShipping: false, rates: VAT_20 },
    });
    expect(totals.lines).toEqual([]);
    expect(totals.shipping).toMatchObject({ tax: money(0, 'GBP'), taxLines: [] });
    // With no merchandise, the order discounts come to nothing.
    expect(totals.discounts.map(({ amount }) => amount.amount)).toEqual([0, 0]);
    expect(totals).toMatchObject(
      amounts('GBP', {
        subtotal: 0,
        discountTotal: 0,
        shippingTotal: 700,
        taxTotal: 0,
        total: 700,
      }),
    );
  });

  it('gives a second free-shipping discount nothing left to take', () => {
    const totals = totalsOf({
      currency: 'USD',
      lines: [{ id: 'a', unitPrice: money(100, 'USD'), quantity: 1, taxable: true }],
      discounts: [
        { id: 'one', code: 'ONE', title: 'Free shipping', kind: 'free_shipping' },
        { id: 'two', code: 'TWO', title: 'Free shipping', kind: 'free_shipping' },
      ],
      shipping: { title: 'Post', code: 'post', amount: money(300, 'USD') },
      tax: { pricesIncludeTax: false, taxShipping: true, rates: [] },
    });
    expect(totals.discounts.map(({ amount }) => amount.amount)).toEqual([300, 0]);
    expect(totals.total).toEqual(money(100, 'USD'));
    expect(totals.taxLines).toEqual([]);
  });

  it('frees nothing when no shipping is chosen', () => {
    const totals = totalsOf({
      currency: 'USD',
      lines: [{ id: 'a', unitPrice: money(100, 'USD'), quantity: 1, taxable: true }],
      discounts: [{ id: 'one', code: 'ONE', title: 'Free shipping', kind: 'free_shipping' }],
      shipping: null,
      tax: { pricesIncludeTax: true, taxShipping: true, rates: [] },
    });
    expect(totals.discounts[0]?.amount).toEqual(money(0, 'USD'));
    expect(totals.total).toEqual(money(100, 'USD'));
  });
});

describe('refused input', () => {
  const usd = (amount: number) => money(amount, 'USD');
  const base: PricingInput = {
    currency: 'USD',
    lines: [{ id: 'a', unitPrice: usd(100), quantity: 1, taxable: true }],
    discounts: [],
    shipping: null,
    tax: { pricesIncludeTax: false, taxShipping: false, rates: [] },
  };

  it.each<[string, PricingInput, string]>([
    [
      'a line in another currency',
      { ...base, lines: [{ id: 'a', unitPrice: money(1, 'EUR'), quantity: 1, taxable: true }] },
      'currency_mismatch',
    ],
    [
      'shipping in another currency',
      { ...base, shipping: { title: 'x', code: 'x', amount: money(1, 'EUR') } },
      'currency_mismatch',
    ],
    [
      'a fixed discount in another currency',
      {
        ...base,
        discounts: [
          {
            id: 'd',
            code: null,
            title: 'd',
            kind: 'fixed_amount',
            amount: money(1, 'EUR'),
            target: 'order',
          },
        ],
      },
      'currency_mismatch',
    ],
    [
      'a quantity of zero',
      { ...base, lines: [{ id: 'a', unitPrice: usd(1), quantity: 0, taxable: true }] },
      'invalid_quantity',
    ],
    [
      'a fractional quantity',
      { ...base, lines: [{ id: 'a', unitPrice: usd(1), quantity: 1.5, taxable: true }] },
      'invalid_quantity',
    ],
    [
      'a negative price',
      { ...base, lines: [{ id: 'a', unitPrice: usd(-1), quantity: 1, taxable: true }] },
      'invalid_amount',
    ],
    [
      'negative shipping',
      { ...base, shipping: { title: 'x', code: 'x', amount: usd(-1) } },
      'invalid_amount',
    ],
    [
      'a negative fixed discount',
      {
        ...base,
        discounts: [
          {
            id: 'd',
            code: null,
            title: 'd',
            kind: 'fixed_amount',
            amount: usd(-1),
            target: 'order',
          },
        ],
      },
      'invalid_amount',
    ],
    [
      'a percentage over 100',
      {
        ...base,
        discounts: [
          {
            id: 'd',
            code: null,
            title: 'd',
            kind: 'percentage',
            percentageBps: 10_001,
            target: 'order',
          },
        ],
      },
      'invalid_percentage',
    ],
    [
      'a negative percentage',
      {
        ...base,
        discounts: [
          {
            id: 'd',
            code: null,
            title: 'd',
            kind: 'percentage',
            percentageBps: -1,
            target: 'order',
          },
        ],
      },
      'invalid_percentage',
    ],
    [
      'a malformed rate',
      { ...base, tax: { ...base.tax, rates: [{ name: 'x', rate: '20%' }] } },
      'invalid_rate',
    ],
    [
      'two lines with one identifier',
      { ...base, lines: [...base.lines, ...base.lines] },
      'duplicate_line',
    ],
    [
      'two discounts with one identifier',
      {
        ...base,
        discounts: [
          { id: 'd', code: null, title: 'd', kind: 'free_shipping' },
          { id: 'd', code: null, title: 'd', kind: 'free_shipping' },
        ],
      },
      'duplicate_discount',
    ],
    [
      'a discount on a line the cart does not have',
      {
        ...base,
        discounts: [
          {
            id: 'd',
            code: null,
            title: 'd',
            kind: 'percentage',
            percentageBps: 10,
            target: { lineIds: ['nope'] },
          },
        ],
      },
      'unknown_line',
    ],
    [
      'amounts past the largest exact integer',
      {
        ...base,
        lines: [{ id: 'a', unitPrice: usd(Number.MAX_SAFE_INTEGER), quantity: 2, taxable: true }],
      },
      'amount_out_of_range',
    ],
    [
      'tax past the largest exact integer',
      {
        ...base,
        lines: [{ id: 'a', unitPrice: usd(Number.MAX_SAFE_INTEGER), quantity: 1, taxable: true }],
        tax: { ...base.tax, rates: [{ name: 'x', rate: '999' }] },
      },
      'amount_out_of_range',
    ],
  ])('refuses %s', (_, input, code) => {
    expect(calculateTotals(input)).toEqual(err(code));
  });
});
