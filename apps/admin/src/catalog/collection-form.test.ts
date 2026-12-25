import { describe, expect, it } from 'vitest';

import type { Collection } from '../api.ts';
import {
  emptyCollectionValues,
  RELATIONS,
  requestOfCollection,
  rulesOf,
  valuesOfCollection,
} from './collection-form.ts';

const USD = { locale: 'en', currency: 'USD' } as const;

describe('collection rules in the rule builder (CAT-005)', () => {
  it('offer the relations each field allows', () => {
    expect(RELATIONS.tag).toEqual(['equals', 'not_equals']);
    expect(RELATIONS.price).toEqual(['equals', 'not_equals', 'greater_than', 'less_than']);
    expect(RELATIONS.title).toContain('starts_with');
  });

  it('read prices in minor units and stock as whole numbers', () => {
    expect(
      rulesOf(
        [
          { field: 'tag', relation: 'equals', value: ' summer ' },
          { field: 'price', relation: 'greater_than', value: '19.99' },
          { field: 'stock', relation: 'less_than', value: '-2' },
        ],
        USD,
      ),
    ).toEqual({
      ok: true,
      rules: [
        { field: 'tag', relation: 'equals', value: 'summer' },
        { field: 'price', relation: 'greater_than', value: 1999 },
        { field: 'stock', relation: 'less_than', value: -2 },
      ],
    });
  });

  it('report the rules that are not complete, by field', () => {
    expect(
      rulesOf(
        [
          { field: 'tag', relation: 'equals', value: '' },
          { field: 'price', relation: 'equals', value: '1.999' },
          { field: 'stock', relation: 'equals', value: '1.5' },
          { field: 'tag', relation: 'greater_than', value: 'x' },
        ],
        USD,
      ),
    ).toEqual({
      ok: false,
      issues: [
        { path: 'rules.0.value', code: 'required' },
        { path: 'rules.1.value', code: 'invalid_amount' },
        { path: 'rules.2.value', code: 'invalid_quantity' },
        { path: 'rules.3.relation', code: 'invalid_value' },
      ],
    });
  });
});

const COLLECTION: Collection = {
  id: 'collection_1',
  title: 'Summer',
  handle: 'summer',
  descriptionHtml: '',
  kind: 'automated',
  rules: [
    { field: 'tag', relation: 'equals', value: 'summer' },
    { field: 'price', relation: 'less_than', value: 5000 },
  ],
  rulesMatch: 'any',
  sortOrder: 'price_asc',
  image: null,
  seo: { title: 'Summer sale', description: null },
  templateSuffix: null,
  published: true,
  publishedAt: null,
  productsCount: 3,
  membershipPending: false,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  version: 2,
};

describe('a collection in the form and back', () => {
  it('shows its values, prices in the store’s currency', () => {
    expect(valuesOfCollection(COLLECTION, USD)).toEqual({
      title: 'Summer',
      handle: 'summer',
      descriptionHtml: '',
      kind: 'automated',
      published: true,
      sortOrder: 'price_asc',
      rulesMatch: 'any',
      rules: [
        { field: 'tag', relation: 'equals', value: 'summer' },
        { field: 'price', relation: 'less_than', value: '50.00' },
      ],
      imageId: null,
      seoTitle: 'Summer sale',
      seoDescription: '',
      template: 'usual',
    });
  });

  it('becomes the request; a manual collection sends no rules', () => {
    const automated = requestOfCollection(valuesOfCollection(COLLECTION, USD), USD);
    expect(automated).toEqual({
      ok: true,
      body: {
        title: 'Summer',
        handle: 'summer',
        descriptionHtml: '',
        published: true,
        sortOrder: 'price_asc',
        rulesMatch: 'any',
        rules: [
          { field: 'tag', relation: 'equals', value: 'summer' },
          { field: 'price', relation: 'less_than', value: 5000 },
        ],
        imageId: null,
        seo: { title: 'Summer sale', description: null },
        templateSuffix: null,
      },
    });
    const manual = requestOfCollection({ ...emptyCollectionValues(), title: ' Gifts ' }, USD);
    expect(manual).toEqual({
      ok: true,
      body: {
        title: 'Gifts',
        descriptionHtml: '',
        published: false,
        sortOrder: 'manual',
        imageId: null,
        seo: { title: null, description: null },
        templateSuffix: null,
      },
    });
    expect(requestOfCollection(emptyCollectionValues(), USD)).toEqual({
      ok: false,
      issues: [{ path: 'title', code: 'required' }],
    });
  });

  it('needs a rule for an automated collection', () => {
    const values = {
      ...emptyCollectionValues(),
      title: 'All',
      kind: 'automated' as const,
      rules: [],
    };
    expect(requestOfCollection(values, USD)).toEqual({
      ok: false,
      issues: [{ path: 'rules', code: 'required' }],
    });
  });
});
