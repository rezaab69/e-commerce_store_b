import type { AppError, Result, Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { DeliveryFields, DeliveryKind } from '../domain/delivery.ts';
import { DELIVERY_OPTIONS_MAX } from '../domain/delivery.ts';
import { shippingTestbed } from '../test-support/testbed.ts';

const NOBODY = '0193a9c4-1a2b-7c3d-8e4f-0000000000ff' as Uuid;
const LINES = [{ quantity: 1, requiresShipping: true, weightGrams: 500 }];
const BERLIN = { countryCode: 'DE', regionCode: '', city: 'Berlin', postalCode: '10115' };

function valueOf<T>(result: Result<T, AppError>): T {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

const fields = (change: Partial<DeliveryFields> = {}): DeliveryFields => ({
  name: 'Collect in store',
  amount: 0,
  instructions: 'Every day, 9 to 18',
  countryCode: '',
  regionCode: '',
  cities: [],
  postalPrefixes: [],
  minOrderAmount: 0,
  isActive: true,
  ...change,
});

describe('pickup and local delivery (FUL-004; P6.7.4)', () => {
  it('are offered beside the rates of the destination, the cheapest first', async () => {
    const bed = shippingTestbed();
    const zone = valueOf(
      await bed.useCases.createZone({
        name: 'Germany',
        countries: [{ countryCode: 'DE', regionCodes: [] }],
      }),
    );
    valueOf(
      await bed.useCases.createRate(zone.id, {
        name: 'Standard',
        kind: 'flat',
        amount: 490,
        minValue: null,
        maxValue: null,
        deliveryEstimate: '',
        isActive: true,
      }),
    );
    const pickup = valueOf(await bed.delivery.create('pickup', fields()));
    const courier = valueOf(
      await bed.delivery.create(
        'local_delivery',
        fields({ name: 'Courier', amount: 300, countryCode: 'DE', cities: ['Berlin'] }),
      ),
    );

    const quote = await bed.quotes.quote(LINES, 2_000, BERLIN);
    expect(quote).toMatchObject({
      kind: 'rates',
      rates: [
        {
          code: `pickup:${pickup.id}`,
          method: 'pickup',
          amount: 0,
          instructions: 'Every day, 9 to 18',
        },
        { code: `local_delivery:${courier.id}`, method: 'local_delivery', amount: 300 },
        { name: 'Standard', method: 'shipping', instructions: '' },
      ],
    });
    const hamburg = await bed.quotes.quote(LINES, 2_000, { ...BERLIN, city: 'Hamburg' });
    expect(hamburg.kind === 'rates' && hamburg.rates.map(({ name }) => name)).toEqual([
      'Collect in store',
      'Standard',
    ]);
  });

  it('let a shopper collect where the store does not ship', async () => {
    const bed = shippingTestbed();
    valueOf(await bed.delivery.create('pickup', fields()));
    expect(await bed.quotes.quote(LINES, 0, { ...BERLIN, countryCode: 'FR' })).toMatchObject({
      kind: 'rates',
      rates: [{ method: 'pickup' }],
    });
    const nothing = [{ quantity: 1, requiresShipping: false, weightGrams: null }];
    expect(await bed.quotes.quote(nothing, 0, BERLIN)).toEqual({ kind: 'not_required' });
  });

  it('change and go', async () => {
    const bed = shippingTestbed();
    const { id } = valueOf(await bed.delivery.create('pickup', fields()));
    expect(valueOf(await bed.delivery.update(id, { isActive: false })).isActive).toBe(false);
    expect(await bed.quotes.quote(LINES, 0, BERLIN)).toEqual({
      kind: 'unavailable',
      reason: 'no_zone',
    });
    valueOf(await bed.delivery.delete(id));
    const gone = { error: { code: 'not_found' } };
    expect(await bed.delivery.delete(id)).toMatchObject(gone);
    expect(await bed.delivery.update(NOBODY, {})).toMatchObject(gone);
  });

  it.each<[DeliveryKind, Partial<DeliveryFields>, string]>([
    ['local_delivery', {}, 'countryCode'],
    ['local_delivery', { countryCode: 'DE', regionCode: 'nowhere' }, 'regionCode'],
  ])('refuses a %s to %o', async (kind, change, path) => {
    const bed = shippingTestbed();
    expect(await bed.delivery.create(kind, fields(change))).toMatchObject({
      error: { code: 'validation_error', issues: [{ path }] },
    });
  });

  it('are at most as many as the contract says', async () => {
    const bed = shippingTestbed();
    for (let index = 0; index < DELIVERY_OPTIONS_MAX; index += 1) {
      valueOf(await bed.delivery.create('pickup', fields()));
    }
    expect(await bed.delivery.create('pickup', fields())).toMatchObject({
      error: { code: 'conflict' },
    });
  });
});
