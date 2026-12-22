// The shipping routes over memory: what they answer, against the contracts. The same routes over HTTP
// and PostgreSQL are in shipping-tax.int.test.ts.
import { ShippingZone, updateShippingRate } from '@sb/contracts';
import { describe, expect, it } from 'vitest';

import { shippingTestbed } from '../test-support/testbed.ts';
import { ShippingController } from './shipping.controller.ts';

const input = (parts: object) => parts as never;
const MISSING = 'sz_01h455vb4pex5vsknk084sn02q';

function controller() {
  return new ShippingController(shippingTestbed().useCases);
}

async function zone(routes: ShippingController, code: string) {
  return routes.createZone(
    input({ body: { name: code, countries: [{ countryCode: code, regionCodes: [] }] } }),
  );
}

describe('the shipping routes', () => {
  it('answer zones with their rates, a page at a time', async () => {
    const routes = controller();
    const { id } = await zone(routes, 'DE');
    await zone(routes, 'FR');
    const body = { name: 'Post', kind: 'flat', price: { amount: 500 }, minValue: null };
    const rate = await routes.createRate(
      input({
        params: { shippingZoneId: id },
        body: { ...body, maxValue: null, deliveryEstimate: '', isActive: true },
      }),
    );
    expect(updateShippingRate.responses[200].parse(rate)).toEqual(rate);

    const first = await routes.listZones(input({ query: { limit: 1 } }));
    expect(first.data.map((entry) => ShippingZone.parse(entry))).toMatchObject([
      { id, rates: [{ id: rate.id, zoneId: id, price: { amount: 500 } }] },
    ]);
    const next = await routes.listZones(
      input({ query: { limit: 1, cursor: first.page.nextCursor } }),
    );
    expect(next).toMatchObject({ data: [{ name: 'FR' }], page: { hasMore: false } });
    const params = { shippingZoneId: id };
    await expect(routes.listRates(input({ params }))).resolves.toEqual({ data: [rate] });
  });

  it('change only what a request names', async () => {
    const routes = controller();
    const { id } = await zone(routes, 'DE');
    const params = { shippingZoneId: id };
    await expect(
      routes.updateZone(input({ params, body: { name: 'Home', countries: undefined } })),
    ).resolves.toMatchObject({ name: 'Home', countries: [{ countryCode: 'DE' }] });
    const rate = await routes.createRate(
      input({ params, body: { name: 'A', kind: 'flat', price: { amount: 1 }, isActive: true } }),
    );
    const change = (body: object) =>
      routes.updateRate(input({ params: { shippingRateId: rate.id }, body }));
    await expect(change({ price: { amount: 2 } })).resolves.toMatchObject({
      name: 'A',
      price: { amount: 2 },
    });
    await expect(change({ isActive: false })).resolves.toMatchObject({ price: { amount: 2 } });
    await routes.deleteRate(input({ params: { shippingRateId: rate.id } }));
    await expect(change({})).rejects.toThrow('Shipping rate');
    await routes.deleteZone(input({ params }));
    await expect(routes.getZone(input({ params }))).rejects.toThrow('Shipping zone');
    await expect(routes.getZone(input({ params: { shippingZoneId: MISSING } }))).rejects.toThrow(
      'Shipping zone',
    );
  });
});
