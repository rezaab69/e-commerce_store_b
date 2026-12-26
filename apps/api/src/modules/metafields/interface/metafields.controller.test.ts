// The metafield routes over memory: what they answer, against the contracts. The same routes over
// HTTP and PostgreSQL are in catalog-enrichment.int.test.ts.
import { createMetafieldDefinition, getProductMetafields } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { countedUnits, STORE } from '../../../test-support/store-jobs.ts';
import type { MetafieldOwner } from '../domain/metafields.ts';
import { metafieldEvents } from '../infrastructure/metafield-events.ts';
import { metafieldsTestbed } from '../test-support/testbed.ts';
import { MetafieldsController } from './metafields.controller.ts';

const input = (parts: object) => parts as never;
const refusal = (code: string) => ({ error: { code } });

function setup() {
  const bed = metafieldsTestbed();
  const routes = new MetafieldsController(bed.metafields);
  const define = (ownerType: MetafieldOwner, key = 'care') =>
    routes.define(
      input({
        body: createMetafieldDefinition.body.parse({ ownerType, key, type: 'text', name: 'Care' }),
      }),
    );
  return { bed, routes, define };
}

describe('the metafield routes (CAT-010)', () => {
  it('define, list, change and delete fields', async () => {
    const { define, routes } = setup();
    const defined = await define('product');
    const params = { metafieldDefinitionId: defined.id };
    expect(createMetafieldDefinition.responses[201].parse(defined)).toEqual(defined);
    expect(await routes.definitions(input({ query: {} }))).toEqual({ data: [defined] });

    const change = (expectedVersion: number) =>
      routes.change(input({ params, body: { name: 'Caring' }, expectedVersion }));
    expect(await change(1)).toMatchObject({ name: 'Caring', version: 2 });
    await expect(change(1)).rejects.toThrow();
    await routes.delete(input({ params }));
    await expect(routes.delete(input({ params }))).rejects.toMatchObject(refusal('not_found'));
  });

  it('read and write the values of every kind of owner', async () => {
    const { bed, define, routes } = setup();
    const owners = [
      ['product', 'productId', 'ofProduct', 'setOfProduct'],
      ['variant', 'variantId', 'ofVariant', 'setOfVariant'],
      ['collection', 'collectionId', 'ofCollection', 'setOfCollection'],
      ['customer', 'customerId', 'ofCustomer', 'setOfCustomer'],
      ['order', 'orderId', 'ofOrder', 'setOfOrder'],
    ] as const;
    for (const [type, param, read, write] of owners) {
      await define(type, `care_${type}`);
      const params = { [param]: encodeTypeId(ID_PREFIXES[type], bed.product) };
      const values = { [`care_${type}`]: 'By hand' };
      const saved = await routes[write](input({ params, body: { values } }));

      expect(saved).toMatchObject({
        data: [{ definition: { ownerType: type }, value: 'By hand' }],
      });
      expect(await routes[read](input({ params }))).toEqual(saved);
      expect(getProductMetafields.responses[200].parse(saved)).toEqual(saved);
    }
  });

  it('know neither an owner the store does not have nor an identifier of another kind', async () => {
    const { bed, routes } = setup();
    const of = (productId: string) => routes.ofProduct(input({ params: { productId } }));

    await expect(of(encodeTypeId(ID_PREFIXES.product, bed.image))).rejects.toMatchObject(
      refusal('not_found'),
    );
    await expect(of(encodeTypeId(ID_PREFIXES.order, bed.product))).rejects.toMatchObject(
      refusal('not_found'),
    );
  });
});

describe('the events of custom data', () => {
  it('are of what shoppers see, and of no customer or order', async () => {
    const rows: Record<string, unknown>[] = [];
    const transaction = {
      insert: () => ({
        values: (row: Record<string, unknown>) => {
          rows.push(row);
          return Promise.resolve();
        },
      }),
    };
    const { context } = countedUnits().units;
    const events = metafieldEvents({ context, controlTransaction: () => transaction as never });
    const id = '0193a9c4-1a2b-7c3d-8e4f-0000000000b1' as Uuid;
    const now = new Date('2026-12-25T00:00:00.000Z');
    await events.valuesChanged(
      [
        { type: 'variant', id },
        { type: 'customer', id },
        { type: 'order', id },
      ],
      now,
    );
    await events.definitionChanged(id, now);

    expect(rows).toMatchObject([
      {
        type: 'metafields.changed',
        storeId: STORE,
        payload: { ownerType: 'variant', ownerId: encodeTypeId(ID_PREFIXES.variant, id) },
      },
      { type: 'metafield_definition.changed', aggregateId: id, actorType: 'system' },
    ]);
  });
});
