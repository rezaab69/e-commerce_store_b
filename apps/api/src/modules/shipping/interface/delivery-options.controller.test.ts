// The routes of pickup and local delivery over memory: what they answer, against the contracts.
import { createDeliveryOption, listDeliveryOptions } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { shippingTestbed } from '../test-support/testbed.ts';
import { DeliveryOptionsController } from './delivery-options.controller.ts';

const input = (parts: object) => parts as never;
const NOT_FOUND = { error: { code: 'not_found' } };

describe('the delivery option routes (FUL-004)', () => {
  it('create, list, change and delete an option', async () => {
    const bed = shippingTestbed();
    const routes = new DeliveryOptionsController(bed.delivery);
    const body = createDeliveryOption.body.parse({
      kind: 'local_delivery',
      name: 'Courier',
      price: { amount: 300 },
      countryCode: 'DE',
      cities: ['Berlin'],
    });
    const created = await routes.create(input({ body }));
    expect(created).toMatchObject({ kind: 'local_delivery', price: { amount: 300 } });
    const listed = await routes.list();
    expect(listDeliveryOptions.responses[200].parse(listed)).toEqual({ data: [created] });

    const params = { deliveryOptionId: created.id };
    expect(
      await routes.update(input({ params, body: { price: { amount: 0 }, name: undefined } })),
    ).toEqual({ ...created, price: { amount: 0 } });
    await routes.delete(input({ params }));
    await expect(routes.delete(input({ params }))).rejects.toMatchObject(NOT_FOUND);
    const other = { deliveryOptionId: encodeTypeId(ID_PREFIXES.order, bed.ids.next()) };
    await expect(routes.delete(input({ params: other }))).rejects.toMatchObject(NOT_FOUND);
  });
});
