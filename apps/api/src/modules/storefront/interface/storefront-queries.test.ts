import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { encodeCursor } from '../../../runtime/http/pagination.ts';
import {
  cursorKeyOf,
  cursorValuesOf,
  filterOf,
  listRequest,
  orderOf,
  positionOf,
  referenceOf,
  uuidsOf,
} from './storefront-queries.ts';

const id = '0193c0a0-0000-7000-8000-0000000000a1' as Uuid;
const page = { limit: 20, facets: false } as const;

describe('references', () => {
  it('are identifiers where they can be, and handles otherwise', () => {
    const product = encodeTypeId(ID_PREFIXES.product, id);

    expect(referenceOf('product', product)).toEqual({ id });
    expect(referenceOf('collection', product)).toEqual({ handle: product });
    expect(referenceOf('product', 'desk-lamp')).toEqual({ handle: 'desk-lamp' });
    expect(uuidsOf('product', [product, 'desk-lamp'])).toEqual([id]);
  });
});

describe('filterOf', () => {
  it('is null without filters, whatever the page, sort and facets', () => {
    expect(filterOf({ ...page, sort: '-price', cursor: 'x', facets: true })).toBeNull();
  });

  it('keeps every filter given, and only those', () => {
    expect(
      filterOf({ ...page, available: false, vendor: ['A', 'B'], productType: ['T'], tag: ['x'] }),
    ).toEqual({ available: false, vendor: ['A', 'B'], productType: ['T'], tags: ['x'] });
  });

  it('groups the values of each option, case aside', () => {
    expect(
      filterOf({
        ...page,
        option: [
          { name: 'Color', value: 'Red' },
          { name: 'Size', value: 'L' },
          { name: 'color', value: 'Blue' },
        ],
      }),
    ).toEqual({
      options: [
        { name: 'Color', values: ['Red', 'Blue'] },
        { name: 'Size', values: ['L'] },
      ],
    });
    expect(filterOf({ ...page, option: [] })).toBeNull();
  });

  it.each([
    [{ 'price[gte]': 100 }, { priceMin: 100 }],
    [{ 'price[gt]': 100 }, { priceMin: 101 }],
    [{ 'price[lte]': 100 }, { priceMax: 100 }],
    [{ 'price[lt]': 100 }, { priceMax: 99 }],
    [{ 'price[gte]': 0 }, { priceMin: 0 }],
    [
      { 'price[gte]': 200, 'price[gt]': 100, 'price[lte]': 300, 'price[lt]': 400 },
      { priceMin: 200, priceMax: 300 },
    ],
  ])('reads %o as whole minor units', (range, expected) => {
    expect(filterOf({ ...page, ...range })).toEqual(expected);
  });
});

describe('orderOf', () => {
  it('is the collection’s own unless the shopper chose one', () => {
    expect(orderOf(undefined)).toBeNull();
    expect(orderOf('price')).toEqual({ by: 'price', direction: 'asc' });
    expect(orderOf('-createdAt')).toEqual({ by: 'createdAt', direction: 'desc' });
  });
});

describe('the cursor of a collection', () => {
  it('names the same place again', () => {
    const after = { kind: 'after', sortOrder: 'title_asc', value: 'Lamp', id } as const;
    const offset = { kind: 'offset', offset: 40 } as const;

    expect(positionOf(encodeCursor('default', cursorValuesOf(after)), 'default', false)).toEqual({
      ok: true,
      value: after,
    });
    expect(positionOf(encodeCursor('k', cursorValuesOf(offset)), 'k', true)).toEqual({
      ok: true,
      value: offset,
    });
    expect(positionOf(undefined, 'k', true)).toEqual({ ok: true, value: null });
    expect(positionOf(undefined, 'k', false)).toEqual({ ok: true, value: null });
  });

  it('belongs to its sort and its filters', () => {
    const keys = [
      cursorKeyOf(undefined, null),
      cursorKeyOf('price', null),
      cursorKeyOf('price', { vendor: ['A'] }),
      cursorKeyOf('price', { vendor: ['B'] }),
      cursorKeyOf('price', { vendor: ['B'] }, 'lamp'),
      cursorKeyOf('price', { vendor: ['B'] }, 'lamps'),
      cursorKeyOf(undefined, null, 'lamps'),
    ];

    expect(new Set(keys).size).toBe(7);
  });

  it.each([
    ['text for a price', ['price_asc', 'Lamp', id]],
    ['text for a position', ['manual', 'Lamp', id]],
    ['a position no column holds', ['manual', 2 ** 40, id]],
    ['a fraction', ['price_asc', 1.5, id]],
    ['no date', ['created_desc', 'yesterday', id]],
    ['a number for a title', ['title_asc', 5, id]],
    ['an unknown order', ['rank_asc', 5, id]],
    ['no identifier', ['title_asc', 'Lamp', '1']],
    ['an offset', [20]],
  ])('is refused when it was tampered with: %s', (_name, values) => {
    expect(positionOf(encodeCursor('default', values), 'default', false)).toMatchObject({
      ok: false,
      error: { code: 'validation_error' },
    });
  });

  it('is refused at an offset before the second page', () => {
    for (const values of [[0], [-20], ['20'], ['title_asc', 'Lamp', id]]) {
      expect(positionOf(encodeCursor('k', values), 'k', true).ok).toBe(false);
    }
  });
});

describe('listRequest', () => {
  const item = { title: 'Lamp', createdAt: new Date('2026-12-14T12:00:00.000Z'), id };

  it.each([
    ['title', 'Lamp'],
    ['createdAt', item.createdAt],
  ] as const)('goes on after the last item, by %s', (field, value) => {
    const sort = { field, direction: 'asc' } as const;
    const first = listRequest({ limit: 2, sort });
    if (!first.ok) throw new Error('refused');
    const cursor = encodeCursor(first.value.sortKey, first.value.positionOf(item));

    const next = listRequest({ limit: 2, sort, cursor });

    expect(first.value.request).toEqual({ limit: 3, sort, after: null });
    expect(next).toMatchObject({ ok: true, value: { request: { after: { value, id } } } });
    expect(listRequest({ limit: 2, sort: { ...sort, direction: 'desc' }, cursor }).ok).toBe(false);
  });
});
