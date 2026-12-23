import { describe, expect, it } from 'vitest';

import { RATES_MAX, type RateFields, type ShippedLine, ZONES_MAX } from '../domain/shipping.ts';
import { shippingTestbed } from '../test-support/testbed.ts';

const country = (countryCode: string, regionCodes: string[] = []) => ({ countryCode, regionCodes });
const rate = (overrides: Partial<RateFields> = {}): RateFields => ({
  name: 'Standard',
  kind: 'flat',
  amount: 490,
  minValue: null,
  maxValue: null,
  deliveryEstimate: '',
  isActive: true,
  ...overrides,
});

async function zoneOf(bed: ReturnType<typeof shippingTestbed>, ...codes: string[]) {
  const created = await bed.useCases.createZone({
    name: codes.join(),
    countries: codes.map((code) => country(code)),
  });
  if (!created.ok) throw new Error(created.error.message);
  return created.value;
}

describe('shipping zones (FUL-001)', () => {
  it('refuse a country of another zone, and keep their own when they change', async () => {
    const bed = shippingTestbed();
    const europe = await zoneOf(bed, 'DE', 'AT');
    const america = await zoneOf(bed, 'US');

    const taken = {
      ok: false,
      error: { code: 'conflict', issues: [{ path: 'countries[1].countryCode', code: 'taken' }] },
    };
    await expect(
      bed.useCases.createZone({ name: 'X', countries: [country('FR'), country('AT')] }),
    ).resolves.toMatchObject(taken);
    await expect(
      bed.useCases.updateZone(america.id, { countries: [country('US'), country('DE')] }),
    ).resolves.toMatchObject(taken);
    await expect(
      bed.useCases.updateZone(europe.id, { countries: [country('DE'), country('FR')] }),
    ).resolves.toMatchObject({ ok: true, value: { name: 'DE,AT' } });
    await expect(bed.useCases.updateZone(europe.id, { name: 'Europe' })).resolves.toMatchObject({
      ok: true,
      value: { name: 'Europe', countries: [country('DE'), country('FR')] },
    });
  });

  it('refuse what is no country, and one zone too many', async () => {
    const bed = shippingTestbed();
    await expect(
      bed.useCases.createZone({ name: 'X', countries: [country('ZZ')] }),
    ).resolves.toMatchObject({ ok: false, error: { issues: [{ code: 'unknown_country' }] } });
    const { addressCountries } = await import('@sb/core/addresses');
    for (const code of addressCountries().slice(0, ZONES_MAX)) await zoneOf(bed, code);
    await expect(
      bed.useCases.createZone({ name: 'X', countries: [country('ZW')] }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'conflict' } });
  });

  it('do not know what was deleted', async () => {
    const { useCases, ...bed } = shippingTestbed();
    const zone = await zoneOf({ useCases, ...bed }, 'DE');
    const added = await useCases.createRate(zone.id, rate());
    if (!added.ok) throw new Error('refused');
    await expect(useCases.deleteZone(zone.id)).resolves.toMatchObject({ ok: true });

    const gone = { ok: false, error: { code: 'not_found' } };
    await expect(useCases.zone(zone.id)).resolves.toMatchObject(gone);
    await expect(useCases.updateZone(zone.id, {})).resolves.toMatchObject(gone);
    await expect(useCases.deleteZone(zone.id)).resolves.toMatchObject(gone);
    await expect(useCases.createRate(zone.id, rate())).resolves.toMatchObject(gone);
    await expect(useCases.updateRate(added.value.id, {})).resolves.toMatchObject(gone);
    await expect(useCases.deleteRate(added.value.id)).resolves.toMatchObject(gone);
  });
});

describe('shipping rates (FUL-001)', () => {
  it('change field by field, and lose their range when they become flat', async () => {
    const { useCases, ...bed } = shippingTestbed();
    const zone = await zoneOf({ useCases, ...bed }, 'DE');
    const added = await useCases.createRate(zone.id, rate({ kind: 'price_based', maxValue: 5000 }));
    if (!added.ok) throw new Error('refused');
    expect(added.value).toMatchObject({ minValue: 0, maxValue: 5000 });

    await expect(useCases.updateRate(added.value.id, { minValue: 5000 })).resolves.toMatchObject({
      ok: false,
      error: { issues: [{ path: 'maxValue', code: 'below_minimum' }] },
    });
    await expect(useCases.updateRate(added.value.id, { kind: 'flat' })).resolves.toMatchObject({
      ok: true,
      value: { name: 'Standard', amount: 490, minValue: null, maxValue: null },
    });
  });

  it('are limited in number', async () => {
    const bed = shippingTestbed();
    const zone = await zoneOf(bed, 'DE');
    for (let count = 0; count < RATES_MAX; count += 1) {
      await bed.useCases.createRate(zone.id, rate());
    }
    await expect(bed.useCases.createRate(zone.id, rate())).resolves.toMatchObject({
      ok: false,
      error: { code: 'conflict' },
    });
    await expect(
      bed.useCases.createRate(zone.id, rate({ kind: 'price_based', minValue: 1, maxValue: 1 })),
    ).resolves.toMatchObject({ ok: false });
  });
});

describe('what a cart is offered (commerce flows §11)', () => {
  const lamp: ShippedLine = { quantity: 1, requiresShipping: true, weightGrams: 1500 };
  const giftCard: ShippedLine = { quantity: 1, requiresShipping: false, weightGrams: null };

  async function shop() {
    const bed = shippingTestbed();
    const germany = await zoneOf(bed, 'DE');
    const america = await bed.useCases.createZone({
      name: 'West',
      countries: [country('US', ['CA', 'OR'])],
    });
    // A zone without rates.
    await zoneOf(bed, 'CH');
    if (!america.ok) throw new Error('refused');
    const rates: [typeof germany.id, RateFields][] = [
      [germany.id, rate({ name: 'Express', amount: 1290 })],
      [germany.id, rate({ kind: 'price_based', maxValue: 5000 })],
      [germany.id, rate({ name: 'Free', kind: 'price_based', amount: 0, minValue: 5000 })],
      [germany.id, rate({ name: 'Off', amount: 1, isActive: false })],
      [america.value.id, rate({ name: 'Light', kind: 'weight_based', maxValue: 2000 })],
      [
        america.value.id,
        rate({ name: 'Heavy', kind: 'weight_based', minValue: 2000, amount: 2000 }),
      ],
    ];
    for (const [zoneId, fields] of rates) await bed.useCases.createRate(zoneId, fields);
    return bed.quotes;
  }

  it.each([
    ['DE', '', [lamp], 4999, ['Standard 490', 'Express 1290']],
    ['DE', '', [lamp], 5000, ['Free 0', 'Express 1290']],
    ['US', 'CA', [lamp], 5000, ['Light 490']],
    ['US', 'CA', [{ ...lamp, quantity: 2 }], 5000, ['Heavy 2000']],
    ['US', 'CA', [lamp, { ...giftCard, weightGrams: 900 }], 5000, ['Light 490']],
    ['US', 'TX', [lamp], 5000, 'no_zone'],
    ['FR', '', [lamp], 5000, 'no_zone'],
    ['CH', '', [lamp], 5000, 'no_rate'],
    ['FR', '', [giftCard], 5000, 'not_required'],
  ])('to %s %s: %#', async (countryCode, regionCode, lines, amount, expected) => {
    const quote = await (await shop()).quote(lines, amount, { countryCode, regionCode });
    const shown =
      quote.kind === 'rates'
        ? quote.rates.map((offered) => `${offered.name} ${String(offered.amount)}`)
        : quote.kind === 'unavailable'
          ? quote.reason
          : quote.kind;
    expect(shown).toEqual(expected);
  });
});

describe('whether the store ships to a country (P4.11.3)', () => {
  it('needs a zone with it and an active rate there', async () => {
    const bed = shippingTestbed();
    expect(await bed.useCases.shipsTo('DE')).toBe(false);

    const zone = await zoneOf(bed, 'DE');
    expect(await bed.useCases.shipsTo('DE')).toBe(false);
    await bed.useCases.createRate(zone.id, rate({ isActive: false }));
    expect(await bed.useCases.shipsTo('DE')).toBe(false);

    await bed.useCases.createRate(zone.id, rate({ name: 'Express' }));
    expect(await bed.useCases.shipsTo('DE')).toBe(true);
    expect(await bed.useCases.shipsTo('US')).toBe(false);
  });
});
