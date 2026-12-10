import { describe, expect, it } from 'vitest';

import { omit } from './object.ts';

describe('omit', () => {
  it('copies the value without the fields named', () => {
    const value = { a: 1, b: 'two', c: undefined };

    const copy = omit(value, ['b', 'c']);

    expect(copy).toEqual({ a: 1 });
    expect('c' in copy).toBe(false);
    expect(value).toEqual({ a: 1, b: 'two', c: undefined });
  });

  it('copies everything when no field is named', () => {
    expect(omit({ a: 1 }, [])).toEqual({ a: 1 });
  });
});
