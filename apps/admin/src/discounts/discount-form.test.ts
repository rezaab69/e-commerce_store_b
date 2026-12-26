import { describe, expect, it } from 'vitest';

import { DISCOUNT } from '../../test/fake-api.ts';
import {
  discountBody,
  type DiscountConventions,
  discountFieldOf,
  type DiscountValues,
  discountValues,
  percentOf,
} from './discount-form.ts';

const GERMAN: DiscountConventions = { locale: 'de', currency: 'EUR', timeZone: 'Europe/Berlin' };
const ENGLISH: DiscountConventions = { ...GERMAN, locale: 'en' };
const EMPTY = discountValues(null, ENGLISH);

const body = (values: Partial<DiscountValues>, conventions = ENGLISH) =>
  discountBody({ ...EMPTY, code: 'TEN', percent: '10', ...values }, conventions, null);
const issuesOf = (values: Partial<DiscountValues>) => {
  const request = body(values);
  return request.ok ? [] : request.issues.map(({ path, code }) => `${path}: ${code}`);
};

describe('the discount form', () => {
  it('shows a discount in the merchant’s way and sends it back as it was', () => {
    const values = discountValues(DISCOUNT, GERMAN);
    expect(values).toMatchObject({
      percent: '12,5',
      minSubtotal: '50,00',
      usageLimit: '100',
      startsAt: '2026-12-01T10:00',
      endsAt: '',
    });
    // The seconds the field does not show stay.
    expect(discountBody(values, GERMAN, DISCOUNT)).toMatchObject({
      ok: true,
      body: {
        value: DISCOUNT.value,
        target: { type: 'products', ids: ['prod_01h455vb4pex5vsknk084sn02q'] },
        minSubtotal: { amount: 5_000 },
        startsAt: DISCOUNT.startsAt,
      },
    });
  });

  it('starts at once and has no conditions unless they are given', () => {
    const request = body({});
    expect(request).toMatchObject({
      ok: true,
      body: { target: { type: 'order' }, usageLimit: null, minSubtotal: null, endsAt: null },
    });
    if (request.ok) expect(request.body.startsAt).toBeUndefined();
  });

  it('reads dates in the store’s time zone', () => {
    expect(body({ startsAt: '2026-12-24T18:00', endsAt: '2027-07-01T00:00' })).toMatchObject({
      body: { startsAt: '2026-12-24T17:00:00.000Z', endsAt: '2027-06-30T22:00:00.000Z' },
    });
  });

  it('sends free shipping for the whole order, whatever was chosen before', () => {
    const products = [{ id: 'prod_01h455vb4pex5vsknk084sn02q', title: 'Lamp' }];
    expect(
      body({ kind: 'free_shipping', scope: 'products', products, percent: 'x' }),
    ).toMatchObject({ body: { value: { kind: 'free_shipping' }, target: { type: 'order' } } });
  });

  it.each([
    [{ code: '' }, ['code: too_small']],
    [{ code: 'TEN OFF' }, ['code: invalid_format']],
    [{ percent: '' }, ['percent: invalid_percent']],
    [{ percent: '0' }, ['percent: invalid_percent']],
    [{ percent: '100.01' }, ['percent: invalid_percent']],
    [{ kind: 'fixed_amount', amount: '0' }, ['amount: invalid_amount']],
    [{ scope: 'products' }, ['products: too_small']],
    [{ scope: 'collections' }, ['collections: too_small']],
    [{ minSubtotal: 'much' }, ['minSubtotal: invalid_amount']],
    [
      { minQuantity: '1.5', usageLimit: '0' },
      ['minQuantity: invalid_number', 'usageLimit: invalid_number'],
    ],
    [{ startsAt: '2026-12-24' }, ['startsAt: invalid_date']],
    [{ startsAt: '2026-12-24T18:00', endsAt: '2026-12-24T18:00' }, ['endsAt: invalid_range']],
  ] as const)('refuses %j', (values, issues) => {
    expect(issuesOf(values)).toEqual(issues);
  });

  it('puts the API’s issues on its fields', () => {
    const chosen = {
      kind: 'fixed_amount',
      scope: 'collections',
      getScope: 'products',
      audience: 'segments',
    } as const;
    expect(discountFieldOf('target.ids[2]', chosen)).toBe('collections');
    expect(discountFieldOf('target', { ...chosen, scope: 'order' })).toBe('scope');
    expect(discountFieldOf('value.amount.amount', chosen)).toBe('amount');
    expect(discountFieldOf('value.percentageBps', { ...chosen, kind: 'percentage' })).toBe(
      'percent',
    );
    expect(discountFieldOf('buyXGetY.get.ids[0]', chosen)).toBe('getProducts');
    expect(discountFieldOf('buyXGetY.get', { ...chosen, getScope: 'order' })).toBe('getScope');
    expect(discountFieldOf('buyXGetY.buyQuantity', chosen)).toBe('buyQuantity');
    expect(discountFieldOf('buyXGetY', chosen)).toBe('percent');
    expect(discountFieldOf('eligibility.ids[1]', chosen)).toBe('segments');
    expect(discountFieldOf('eligibility', { ...chosen, audience: 'everyone' })).toBe('audience');
    expect(discountFieldOf('code', chosen)).toBe('code');
    expect(discountFieldOf('elsewhere', chosen)).toBeNull();
  });

  it('writes basis points as a percentage', () => {
    expect([1, 50, 1_250, 10_000].map(percentOf)).toEqual(['0.01', '0.50', '12.50', '100.00']);
  });
});
