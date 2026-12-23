import { TAX_RATES_MAX } from '@sb/contracts';
import { describe, expect, it } from 'vitest';

import { shortDecimal, storePlace, TAX_RATES_LIMIT } from '../domain/tax-rates.ts';
import { taxTestbed } from '../test-support/testbed.ts';

type Bed = ReturnType<typeof taxTestbed>;

async function add(bed: Bed, countryCode: string, regionCode: string, name: string, rate: string) {
  const created = await bed.useCases.create({ countryCode, regionCode, name, rate });
  if (!created.ok) throw new Error(created.error.message);
  return created.value;
}

describe('the merchant’s tax rates (TAX-002)', () => {
  it('are of a country or one of its regions, each name once', async () => {
    const bed = taxTestbed();
    const vat = await add(bed, 'DE', '', 'VAT', '0.19');
    await add(bed, 'US', 'CA', 'VAT', '0.0725');

    await expect(
      bed.useCases.create({ countryCode: 'ZZ', regionCode: '', name: 'VAT', rate: '0' }),
    ).resolves.toMatchObject({ ok: false, error: { issues: [{ code: 'unknown_country' }] } });
    await expect(bed.useCases.update(vat.id, { regionCode: 'BY' })).resolves.toMatchObject({
      ok: false,
      error: { issues: [{ path: 'regionCode', code: 'unknown_region' }] },
    });
    const taken = { ok: false, error: { code: 'conflict', issues: [{ code: 'taken' }] } };
    await expect(
      bed.useCases.create({ countryCode: 'DE', regionCode: '', name: 'VAT', rate: '0.07' }),
    ).resolves.toMatchObject(taken);
    await expect(
      bed.useCases.update(vat.id, { countryCode: 'US', regionCode: 'CA' }),
    ).resolves.toMatchObject(taken);
    await expect(bed.useCases.update(vat.id, { rate: '0.2' })).resolves.toMatchObject({
      ok: true,
      value: { name: 'VAT', rate: '0.2' },
    });
  });

  it('are gone once deleted, and limited in number', async () => {
    const bed = taxTestbed();
    const { id } = await add(bed, 'DE', '', 'VAT', '0.19');
    await expect(bed.useCases.delete(id)).resolves.toMatchObject({ ok: true });
    await expect(bed.useCases.delete(id)).resolves.toMatchObject({ ok: false });
    await expect(bed.useCases.update(id, {})).resolves.toMatchObject({ ok: false });

    expect(TAX_RATES_LIMIT).toBe(TAX_RATES_MAX);
    for (let count = 0; count < TAX_RATES_LIMIT; count += 1) {
      await add(bed, 'DE', '', `Tax ${String(count)}`, '0.01');
    }
    await expect(
      bed.useCases.create({ countryCode: 'FR', regionCode: '', name: 'TVA', rate: '0.2' }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'conflict' } });
  });
});

describe('how a sale is taxed (commerce flows §10)', () => {
  const at = (countryCode: string, regionCode = '') => ({ countryCode, regionCode });

  it.each([
    ['the shipping address', { shipping: at('US', 'CA'), billing: at('DE') }, ['Federal', 'State']],
    ['a region without its own rates', { shipping: at('US', 'TX'), billing: null }, ['Federal']],
    ['the billing address when nothing ships', { shipping: null, billing: at('FR') }, ['TVA']],
    ['the store at last', { shipping: null, billing: null }, ['MwSt']],
    ['a country without rates', { shipping: at('CH'), billing: at('DE') }, []],
  ])('at %s', async (_, addresses, names) => {
    const bed = taxTestbed();
    await add(bed, 'US', '', 'Federal', '0.01');
    await add(bed, 'US', 'CA', 'State', '0.0725');
    await add(bed, 'FR', '', 'TVA', '0.2');
    await add(bed, 'DE', '', 'MwSt', '0.19');

    const taxes = await bed.taxes.forSale(addresses);
    expect(taxes).toMatchObject({ pricesIncludeTax: true, taxShipping: false });
    expect(taxes.rates.map(({ name }) => name)).toEqual(names);
  });

  it('has no rates before the destination is known', async () => {
    const bed = taxTestbed();
    await add(bed, 'DE', '', 'MwSt', '0.19');
    await expect(bed.taxes.beforeDestination()).resolves.toEqual({
      pricesIncludeTax: true,
      taxShipping: false,
      rates: [],
      place: null,
    });
  });
});

it('finds the region of the store by the name the merchant wrote', () => {
  expect(storePlace('US', 'california')).toEqual({ countryCode: 'US', regionCode: 'CA' });
  expect(storePlace('DE', 'Bayern')).toEqual({ countryCode: 'DE', regionCode: '' });
});

it.each([
  ['0.190000', '0.19'],
  ['0.081234', '0.081234'],
  ['0.000000', '0'],
  ['1.000000', '1'],
  ['0', '0'],
])('writes the rate %s as %s', (rate, short) => {
  expect(shortDecimal(rate)).toBe(short);
});
