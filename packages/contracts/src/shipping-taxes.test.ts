import { describe, expect, it } from 'vitest';

import { createShippingRate, createShippingZone, SHIPPING_ROUTES } from './shipping.ts';
import { createTaxRate, TAX_ROUTES } from './taxes.ts';

describe('the shipping and tax contracts (P4-WP4)', () => {
  it('let staff read with one permission and change with another', () => {
    for (const { permission, method } of [...SHIPPING_ROUTES, ...TAX_ROUTES]) {
      expect(permission).toBe(method === 'GET' ? 'settings:read' : 'settings:write');
    }
  });

  it('take a zone of whole countries and a flat rate with little more than a name', () => {
    expect(
      createShippingZone.body.parse({ name: ' EU ', countries: [{ countryCode: 'DE' }] }),
    ).toEqual({ name: 'EU', countries: [{ countryCode: 'DE', regionCodes: [] }] });
    expect(createShippingZone.body.safeParse({ name: 'EU', countries: [] }).success).toBe(false);
    expect(
      createShippingRate.body.parse({ name: 'Post', kind: 'flat', price: { amount: 0 } }),
    ).toEqual({
      name: 'Post',
      kind: 'flat',
      price: { amount: 0 },
      minValue: null,
      maxValue: null,
      deliveryEstimate: '',
      isActive: true,
    });
  });

  it.each([
    ['0', true],
    ['0.19', true],
    ['0.081234', true],
    ['1', true],
    ['1.000001', false],
    ['19', false],
    ['0.0812345', false],
    ['-0.1', false],
    ['.2', false],
  ])('take the tax rate %s: %s', (rate, valid) => {
    const body = { countryCode: 'DE', name: 'VAT', rate };
    expect(createTaxRate.body.safeParse(body).success).toBe(valid);
  });
});
