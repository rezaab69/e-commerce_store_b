// The tax-rate routes over memory: what they answer, against the contracts. The same routes over HTTP
// and PostgreSQL are in shipping-tax.int.test.ts.
import { TaxRate } from '@sb/contracts';
import { expect, it } from 'vitest';

import { taxTestbed } from '../test-support/testbed.ts';
import { TaxRatesController } from './tax-rates.controller.ts';

const input = (parts: object) => parts as never;

it('list, change and delete tax rates', async () => {
  const routes = new TaxRatesController(taxTestbed().useCases);
  const add = (countryCode: string) =>
    routes.create(input({ body: { countryCode, regionCode: '', name: 'VAT', rate: '0.2' } }));
  const french = await add('FR');
  await add('DE');
  expect(TaxRate.parse(french)).toEqual(french);

  const first = await routes.list(input({ query: { limit: 1 } }));
  expect(first.data).toMatchObject([{ countryCode: 'DE' }]);
  const cursor = first.page.nextCursor;
  await expect(routes.list(input({ query: { limit: 1, cursor } }))).resolves.toEqual({
    data: [french],
    page: { nextCursor: null, hasMore: false },
  });

  const params = { taxRateId: french.id };
  const changes = { rate: '0.055', name: 'TVA', countryCode: 'FR', regionCode: '' };
  await expect(routes.update(input({ params, body: changes }))).resolves.toEqual({
    ...french,
    ...changes,
  });
  await expect(routes.update(input({ params, body: {} }))).resolves.toMatchObject(changes);
  await routes.delete(input({ params }));
  await expect(routes.delete(input({ params }))).rejects.toThrow('Tax rate');
});
