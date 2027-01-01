import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
  fakeApi,
  IDS,
  me,
  problem,
  SHIPPING_ZONE,
  storeOfMe,
  TAX_RATES,
  TAX_SETTINGS,
} from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';
import { rateBody, rateValues } from './shipping/rate-form.ts';
import { percentOf, taxRateBody } from './taxes/tax-rate-form.ts';

const SHIPPING = `/stores/${IDS.store}/settings/shipping`;
const TAXES = `/stores/${IDS.store}/settings/taxes`;
const params = { storeId: IDS.store };
const EMPTY = { data: [], page: { nextCursor: null, hasMore: false } };

const readOnly = () =>
  Promise.resolve(me({ stores: [storeOfMe({ permissions: ['store:read', 'settings:read'] })] }));

describe('Settings → Shipping & delivery (FUL-001, P4.4.5)', () => {
  it('shows each zone with its countries, and when each rate applies', async () => {
    renderAdmin(SHIPPING);
    const table = await screen.findByRole('table', { name: 'Rates of Europe' });
    expect(screen.getByText('Germany, United States (2 regions)')).toBeTruthy();
    const [free, parcel] = within(table).getAllByRole('row').slice(1);
    if (free === undefined || parcel === undefined) throw new Error('two rates are listed');
    expect(within(free).getByText('Orders from 50 EUR')).toBeTruthy();
    expect(within(free).getByText('Off')).toBeTruthy();
    expect(within(parcel).getByText('Below 2.5 kg')).toBeTruthy();
    expect(within(parcel).getByText('4.90 EUR')).toBeTruthy();
  });

  it('adds the first zone: countries found by name, with regions', async () => {
    const api = fakeApi({
      listShippingZones: () => Promise.resolve(EMPTY),
      createShippingZone: () => Promise.resolve(SHIPPING_ZONE),
    });
    const { user } = renderAdmin(SHIPPING, api);
    expect(await screen.findByText('You do not ship anywhere yet')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Add zone' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add shipping zone' });
    const save = within(dialog).getByRole('button', { name: 'Save zone' });
    await user.click(save);
    expect(within(dialog).getByText('Give the zone a name.')).toBeTruthy();
    expect(within(dialog).getByText('Select at least one country.')).toBeTruthy();

    await user.type(within(dialog).getByLabelText('Name'), 'North America');
    const search = within(dialog).getByLabelText('Search countries');
    await user.type(search, 'united st{Enter}');
    await user.click(within(dialog).getByLabelText('United States'));
    await user.clear(search);
    await user.type(search, 'nowhere');
    expect(within(dialog).getByText('No country matches.')).toBeTruthy();
    expect(within(dialog).getByText('1 country selected')).toBeTruthy();
    await user.click(within(dialog).getByText('Regions of United States'));
    await user.click(within(dialog).getByLabelText('Oregon'));
    await user.click(within(dialog).getByLabelText('California'));
    await user.click(within(dialog).getByLabelText('Oregon'));
    await user.click(save);
    expect(await screen.findByText('Zone saved')).toBeTruthy();
    expect(api.createShippingZone).toHaveBeenCalledWith({
      params,
      body: {
        name: 'North America',
        countries: [{ countryCode: 'US', regionCodes: ['CA'] }],
      },
    });
  });

  it('changes a zone, without the countries of the others', async () => {
    const other = {
      ...SHIPPING_ZONE,
      id: 'sz_01h455vb4pex5vsknk084sn02r',
      name: 'Alps',
      rates: [],
    };
    const zones = [
      { ...SHIPPING_ZONE },
      { ...other, countries: [{ countryCode: 'CH', regionCodes: [] }] },
    ];
    const api = fakeApi({
      listShippingZones: () => Promise.resolve({ ...EMPTY, data: zones }),
      updateShippingZone: () => Promise.reject(problem(409, { code: 'conflict' })),
    });
    const { user } = renderAdmin(SHIPPING, api);
    expect(await screen.findByText(/This zone has no rates/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Edit zone Europe' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit shipping zone' });
    expect(within(dialog).getByLabelText<HTMLInputElement>('Switzerland (in Alps)').disabled).toBe(
      true,
    );
    // The zone's own countries come first.
    const [first, second] = within(dialog).getAllByRole('listitem');
    expect([first?.textContent, second?.textContent]).toEqual(['Germany', 'United States']);
    await user.click(within(dialog).getByLabelText('Germany'));
    const save = within(dialog).getByRole('button', { name: 'Save zone' });
    await user.click(save);
    expect(await within(dialog).findByText(/was added to another zone meanwhile/)).toBeTruthy();
    api.updateShippingZone.mockImplementation(() => Promise.reject(problem(500)));
    await user.click(save);
    await waitFor(() => {
      expect(within(dialog).getAllByRole('alert').length).toBeGreaterThan(0);
    });
    api.updateShippingZone.mockImplementation(() => Promise.resolve(SHIPPING_ZONE));
    await user.click(save);
    expect(await screen.findByText('Zone saved')).toBeTruthy();
    expect(api.updateShippingZone).toHaveBeenLastCalledWith({
      params: { ...params, shippingZoneId: SHIPPING_ZONE.id },
      body: { name: 'Europe', countries: [{ countryCode: 'US', regionCodes: ['CA', 'OR'] }] },
    });
  });

  it('adds a rate by order value, checked before it is sent', async () => {
    const api = fakeApi({
      createShippingRate: () =>
        Promise.reject(
          problem(422, { errors: [{ path: 'maxValue', code: 'below_minimum', message: 'x' }] }),
        ),
    });
    const { user } = renderAdmin(SHIPPING, api);
    await user.click(await screen.findByRole('button', { name: 'Add rate to Europe' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add rate' });
    const save = within(dialog).getByRole('button', { name: 'Save rate' });
    await user.click(save);
    expect(within(dialog).getByText('Give the rate a name.')).toBeTruthy();
    expect(within(dialog).getByText('Enter a price, or 0 for free.')).toBeTruthy();
    await user.type(within(dialog).getByLabelText('Name'), 'Standard');
    await user.type(within(dialog).getByLabelText('Price (EUR)'), '4.90');
    await user.click(within(dialog).getByRole('combobox', { name: 'Depends on' }));
    await user.click(await screen.findByRole('option', { name: 'The value of the order' }));
    await user.type(within(dialog).getByLabelText('Below order value (EUR)'), '50');
    await user.click(save);
    expect(
      await within(dialog).findByText('The upper limit must be above the lower one.'),
    ).toBeTruthy();
    const [zone] = [SHIPPING_ZONE.rates[1]];
    if (zone === undefined) throw new Error('the zone has two rates');
    api.createShippingRate.mockImplementation(() => Promise.resolve(zone));
    await user.click(save);
    expect(await screen.findByText('Rate saved')).toBeTruthy();
    expect(api.createShippingRate).toHaveBeenLastCalledWith({
      params: { ...params, shippingZoneId: SHIPPING_ZONE.id },
      body: {
        name: 'Standard',
        kind: 'price_based',
        price: { amount: 490 },
        minValue: null,
        maxValue: 5000,
        deliveryEstimate: '',
        isActive: true,
      },
    });
  });

  it('edits and deletes a rate, and deletes a zone', async () => {
    const rate = SHIPPING_ZONE.rates[1];
    if (rate === undefined) throw new Error('the zone has two rates');
    const api = fakeApi({
      updateShippingRate: () => Promise.reject(problem(500)),
      deleteShippingRate: () => Promise.reject(problem(500)),
      deleteShippingZone: () => Promise.resolve(undefined),
    });
    const { user } = renderAdmin(SHIPPING, api);
    await user.click(await screen.findByRole('button', { name: 'Edit rate Parcel' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit rate' });
    const below = within(dialog).getByLabelText<HTMLInputElement>('Below weight (kg)');
    expect(below.value).toBe('2.5');
    await user.click(within(dialog).getByRole('button', { name: 'Save rate' }));
    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    api.updateShippingRate.mockImplementation(() => Promise.resolve(rate));
    await user.click(within(dialog).getByRole('button', { name: 'Save rate' }));
    expect(await screen.findByText('Rate saved')).toBeTruthy();

    const remove = async (button: string, title: string) => {
      await user.click(screen.getByRole('button', { name: button }));
      const confirm = await screen.findByRole('alertdialog', { name: title });
      await user.click(within(confirm).getByRole('button', { name: 'Delete' }));
    };
    await remove('Delete rate Parcel', 'Delete the rate Parcel?');
    expect(await screen.findByText('It was not deleted')).toBeTruthy();
    await remove('Delete zone Europe', 'Delete the zone Europe?');
    expect(await screen.findByText('Deleted')).toBeTruthy();
    expect(api.deleteShippingZone).toHaveBeenCalledWith({
      params: { ...params, shippingZoneId: SHIPPING_ZONE.id },
    });
  });

  it('can be read by a role that cannot change it, and tried again when it fails', async () => {
    const api = fakeApi({
      getMe: readOnly,
      listShippingZones: () => Promise.reject(problem(422)),
    });
    const { user } = renderAdmin(SHIPPING, api);
    const retry = await screen.findByRole('button', { name: 'Try again' });
    api.listShippingZones.mockImplementation(() =>
      Promise.resolve({ ...EMPTY, data: [SHIPPING_ZONE] }),
    );
    await user.click(retry);
    expect(await screen.findByRole('table', { name: 'Rates of Europe' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /zone|rate/i })).toBeNull();
  });
});

describe('the values of a rate', () => {
  const conventions = { locale: 'de', currency: 'EUR', weightUnit: 'kg' } as const;

  it('are written as the reader writes numbers, and come back the same', () => {
    for (const rate of SHIPPING_ZONE.rates) {
      const back = rateBody(rateValues(rate, conventions), conventions);
      if (!back.ok) throw new Error('the values are accepted');
      const minValue = rate.minValue === 0 ? null : rate.minValue;
      expect({ id: rate.id, zoneId: rate.zoneId, ...back.body }).toEqual({ ...rate, minValue });
    }
  });

  it('are refused where they are no numbers, or the range is empty', () => {
    const values = { ...rateValues(null, conventions), name: 'A', price: '1' };
    const codes = (changes: object) => {
      const result = rateBody({ ...values, ...changes }, conventions);
      return result.ok ? [] : result.issues.map(({ path, code }) => `${path}:${code}`);
    };
    expect(codes({ kind: 'weight_based', minValue: 'x' })).toEqual(['minValue:invalid_weight']);
    expect(codes({ kind: 'price_based', maxValue: 'x' })).toEqual(['maxValue:invalid_amount']);
    expect(codes({ kind: 'price_based', minValue: '5', maxValue: '5' })).toEqual([
      'maxValue:below_minimum',
    ]);
    // A flat rate has no range, whatever was typed before.
    expect(codes({ kind: 'flat', minValue: 'x' })).toEqual([]);
  });
});

describe('Settings → Taxes (TAX-001, TAX-002, P4.4.5)', () => {
  it('saves how prices are meant, at the version there is once it changed meanwhile', async () => {
    const api = fakeApi({
      updateTaxSettings: () =>
        Promise.reject(problem(412, { current: { ...TAX_SETTINGS, version: 7 } })),
    });
    const { user } = renderAdmin(TAXES, api);
    await user.click(await screen.findByLabelText('Prices include tax'));
    const save = screen.getByRole('button', { name: 'Save' });
    await user.click(save);
    expect(
      await screen.findByText('The store’s settings changed while you were here'),
    ).toBeTruthy();
    api.updateTaxSettings.mockImplementation(() => Promise.reject(problem(500)));
    await user.click(save);
    expect(await screen.findByText('The settings were not saved')).toBeTruthy();
    const body = { pricesIncludeTax: true, taxShipping: false };
    api.updateTaxSettings.mockImplementation(() => Promise.resolve({ ...body, version: 8 }));
    await user.click(save);
    expect(await screen.findByText('Settings saved')).toBeTruthy();
    expect(api.updateTaxSettings).toHaveBeenLastCalledWith({ params, body, expectedVersion: 7 });
  });

  it('lists every rate with its place, over several pages', async () => {
    const [german, american] = TAX_RATES;
    if (german === undefined || american === undefined) throw new Error('two rates');
    const api = fakeApi({
      listTaxRates: ({ query }) =>
        Promise.resolve(
          query?.cursor === undefined
            ? { data: [german], page: { nextCursor: 'next', hasMore: true } }
            : { data: [american], page: { nextCursor: null, hasMore: false } },
        ),
    });
    renderAdmin(TAXES, api);
    const table = await screen.findByRole('table', { name: 'Tax rates' });
    expect(within(table).getByText('Germany')).toBeTruthy();
    expect(within(table).getByText('19%')).toBeTruthy();
    expect(within(table).getByText('United States, California')).toBeTruthy();
    expect(within(table).getByText('7.25%')).toBeTruthy();
  });

  it('adds a rate in the store’s country, or in a region of another', async () => {
    const api = fakeApi({
      listTaxRates: () => Promise.resolve(EMPTY),
      createTaxRate: () =>
        Promise.reject(problem(409, { errors: [{ path: 'name', code: 'taken', message: 'x' }] })),
    });
    const { user } = renderAdmin(TAXES, api);
    expect(await screen.findByText('No tax rates yet, so no tax is charged.')).toBeTruthy();
    const add = screen.getByRole<HTMLButtonElement>('button', { name: 'Add tax rate' });
    await waitFor(() => {
      expect(add.disabled).toBe(false);
    });
    await user.click(add);
    const dialog = await screen.findByRole('dialog', { name: 'Add tax rate' });
    const save = within(dialog).getByRole('button', { name: 'Save tax rate' });
    await user.click(save);
    expect(within(dialog).getByText('Give the tax a name.')).toBeTruthy();
    expect(within(dialog).getByText('Enter a percentage from 0 to 100, such as 19.')).toBeTruthy();
    expect(within(dialog).queryByRole('combobox', { name: 'Region' })).toBeNull();
    await user.click(within(dialog).getByRole('combobox', { name: 'Country' }));
    await user.click(await screen.findByRole('option', { name: 'United States' }));
    await user.click(within(dialog).getByRole('combobox', { name: 'Region' }));
    await user.click(await screen.findByRole('option', { name: 'Texas' }));
    await user.type(within(dialog).getByLabelText('Name'), 'Sales tax');
    await user.type(within(dialog).getByLabelText('Rate (%)'), '6.25');
    await user.click(save);
    expect(
      await within(dialog).findByText('This place has a tax of this name already.'),
    ).toBeTruthy();
    const [saved] = TAX_RATES;
    if (saved === undefined) throw new Error('a rate');
    api.createTaxRate.mockImplementation(() => Promise.resolve(saved));
    await user.click(save);
    expect(await screen.findByText('Tax rate saved')).toBeTruthy();
    expect(api.createTaxRate).toHaveBeenLastCalledWith({
      params,
      body: { countryCode: 'US', regionCode: 'TX', name: 'Sales tax', rate: '0.0625' },
    });
  });

  it('edits and deletes a rate', async () => {
    const [german] = TAX_RATES;
    if (german === undefined) throw new Error('a rate');
    const api = fakeApi({
      updateTaxRate: () => Promise.reject(problem(500)),
      deleteTaxRate: () => Promise.reject(problem(500)),
    });
    const { user } = renderAdmin(TAXES, api);
    await user.click(await screen.findByRole('button', { name: 'Edit MwSt in Germany' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit tax rate' });
    const save = within(dialog).getByRole('button', { name: 'Save tax rate' });
    await user.click(save);
    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    api.updateTaxRate.mockImplementation(() => Promise.resolve(german));
    await user.click(save);
    expect(await screen.findByText('Tax rate saved')).toBeTruthy();
    const { id, ...body } = german;
    expect(api.updateTaxRate).toHaveBeenLastCalledWith({
      params: { ...params, taxRateId: id },
      body,
    });

    const remove = async () => {
      await user.click(screen.getByRole('button', { name: 'Delete MwSt in Germany' }));
      const confirm = await screen.findByRole('alertdialog', { name: 'Delete MwSt in Germany?' });
      await user.click(within(confirm).getByRole('button', { name: 'Delete' }));
    };
    await remove();
    expect(await screen.findByText('The tax rate was not deleted')).toBeTruthy();
    api.deleteTaxRate.mockImplementation(() => Promise.resolve(undefined));
    await remove();
    expect(await screen.findByText('Tax rate deleted')).toBeTruthy();
  });

  it('can be read by a role that cannot change it, and tried again when it fails', async () => {
    const api = fakeApi({
      getMe: readOnly,
      getTaxSettings: () => Promise.reject(problem(422)),
      listTaxRates: () => Promise.reject(problem(422)),
    });
    const { user } = renderAdmin(TAXES, api);
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(2);
    });
    api.getTaxSettings.mockImplementation(() => Promise.resolve(TAX_SETTINGS));
    api.listTaxRates.mockImplementation(() => Promise.resolve(EMPTY));
    for (const retry of screen.getAllByRole('button', { name: 'Try again' })) {
      await user.click(retry);
    }
    const box = await screen.findByLabelText<HTMLInputElement>('Prices include tax');
    expect(box.matches(':disabled')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Add tax rate' })).toBeNull();
  });
});

it.each([
  ['0', '0'],
  ['0.05', '5'],
  ['0.2', '20'],
  ['0.0725', '7.25'],
  ['0.081234', '8.1234'],
  ['1', '100'],
])('a rate of %s is %s percent, and back', (rate, percent) => {
  expect(percentOf(rate)).toBe(percent);
  const values = { countryCode: 'DE', regionCode: 'CA', name: 'VAT', percent };
  expect(taxRateBody(values, 'en')).toEqual({
    ok: true,
    body: { countryCode: 'DE', regionCode: '', name: 'VAT', rate },
  });
});
