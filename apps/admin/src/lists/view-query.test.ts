import { describe, expect, it } from 'vitest';

import { isSameView, viewQueryOf } from './view-query.ts';

describe('what a saved view keeps (P8.7.5)', () => {
  it('is the search, the filters and the sort, without the page', () => {
    expect(
      viewQueryOf({ q: 'lamp', status: 'draft', tag: undefined, cursor: 'abc', previous: [''] }),
    ).toEqual({ q: 'lamp', status: 'draft' });
  });

  it('is the same view whatever the order', () => {
    expect(isSameView({ a: '1', b: '2' }, { b: '2', a: '1' })).toBe(true);
    expect(isSameView({ a: '1' }, { a: '1', b: '2' })).toBe(false);
    expect(isSameView({ a: '1' }, { a: '2' })).toBe(false);
    expect(isSameView({ a: '1' }, { b: '1' })).toBe(false);
  });
});
