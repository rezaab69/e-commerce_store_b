import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { metafieldsTestbed, NO_RULES } from '../test-support/testbed.ts';

const imageId = (id: Uuid) => encodeTypeId(ID_PREFIXES.media, id);

describe('the fields a merchant defines (CAT-010)', () => {
  it('have a key of their own for each kind of owner', async () => {
    const { metafields, define } = metafieldsTestbed();
    await define();
    await define({ ownerType: 'collection' });
    expect(
      await metafields.define({
        ownerType: 'product',
        key: 'care',
        type: 'number',
        name: 'Other',
        description: '',
        rules: NO_RULES,
        isVisible: false,
      }),
    ).toMatchObject({ error: { code: 'conflict', issues: [{ path: 'key', code: 'taken' }] } });
    expect(await metafields.definitions('collection')).toHaveLength(1);
  });

  it('change by version, and tell the storefront when shoppers may see it', async () => {
    const { metafields, define, events } = metafieldsTestbed();
    const { id } = await define({ isVisible: false });
    await metafields.change(id, 1, { name: 'Caring' });
    expect(events).toEqual([]);
    expect(await metafields.change(id, 1, { name: 'Late' })).toMatchObject({
      value: { kind: 'conflict', current: { name: 'Caring', version: 2 } },
    });
    await metafields.change(id, 2, { isVisible: true });
    await metafields.delete(id);
    expect(events).toEqual(['definition', 'definition']);
    expect(await metafields.delete(id)).toMatchObject({ error: { code: 'not_found' } });
    expect(await metafields.change(id, 3, {})).toMatchObject({ error: { code: 'not_found' } });
  });

  it('are fifty for each kind at most', async () => {
    const { define } = metafieldsTestbed();
    for (let n = 0; n < 50; n += 1) await define({ key: `field_${String(n)}` });
    await expect(define({ key: 'one_more' })).rejects.toThrow('At most 50');
  });
});

describe('the values of a record', () => {
  it('are saved together or not at all', async () => {
    const { metafields, define, product, image, events } = metafieldsTestbed();
    await define();
    await define({ key: 'watts', type: 'number', name: 'Watts', isVisible: false });
    await define({ key: 'label', type: 'image', name: 'Label' });
    const refused = await metafields.set('product', product, {
      care: 'Dust it',
      watts: 'nine',
      label: 'med_nothing',
      other: 1,
    });
    expect(refused).toMatchObject({
      error: {
        issues: [
          { path: 'values.watts', code: 'invalid_type' },
          { path: 'values.other', code: 'unknown_key' },
          { path: 'values.label', code: 'unavailable' },
        ],
      },
    });
    expect(await metafields.shown([product])).toEqual(new Map());

    await metafields.set('product', product, { care: 'Dust it', watts: 9, label: imageId(image) });
    const saved = await metafields.of('product', product);
    expect(saved.ok && saved.value.map(({ value }) => value)).toEqual([
      'Dust it',
      imageId(image),
      9,
    ]);
    // The number is for staff alone.
    expect((await metafields.shown([product])).get(product)).toMatchObject([
      { key: 'care', value: 'Dust it', image: null },
      { key: 'label', image: { id: image } },
    ]);
    expect(events).toEqual(['values of a product']);
    // A field shoppers never see changes nothing for them; an empty text is no value.
    await metafields.set('product', product, { watts: null });
    await metafields.set('product', product, { care: '  ' });
    expect(events).toHaveLength(2);
    expect((await metafields.shown([product])).get(product)).toHaveLength(1);
  });

  it('belong to a record there is', async () => {
    const { metafields, image } = metafieldsTestbed();
    expect(await metafields.of('product', image)).toMatchObject({ error: { code: 'not_found' } });
    expect(await metafields.set('product', image, {})).toMatchObject({
      error: { code: 'not_found' },
    });
  });

  it('are media in use, and let it go when it is deleted (MED-003)', async () => {
    const { metafields, define, product, image, events } = metafieldsTestbed();
    await define({ key: 'label', type: 'image', name: 'Label' });
    await metafields.set('product', product, { label: imageId(image) });
    expect(await metafields.usesOf(image)).toBe(1);
    await metafields.release(image);
    expect(await metafields.usesOf(image)).toBe(0);
    await metafields.release(image);
    expect(events).toEqual(['values of a product', 'values of a product']);
  });
});
