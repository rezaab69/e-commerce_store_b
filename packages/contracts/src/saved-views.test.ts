import { describe, expect, it } from 'vitest';

import { createSavedView } from './saved-views.ts';

describe('a saved view (P8.7.5)', () => {
  const accepts = (query: object) =>
    createSavedView.body.safeParse({ list: 'products', name: 'On sale', query }).success;

  it('holds the search of a list, and no more of it than a list has', () => {
    const fields = (count: number) =>
      Object.fromEntries(Array.from({ length: count }, (_, index) => [`f${String(index)}`, 'x']));
    expect(accepts({ status: 'active', sort: '-createdAt' })).toBe(true);
    expect(accepts(fields(20))).toBe(true);
    expect(accepts(fields(21))).toBe(false);
  });

  it('refuses names that are no field, and empty values', () => {
    expect(accepts({ 'a b': 'x' })).toBe(false);
    expect(accepts({ status: '' })).toBe(false);
  });
});
