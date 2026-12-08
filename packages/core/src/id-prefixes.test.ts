import { describe, expect, it } from 'vitest';

import { ID_PREFIXES } from './id-prefixes.ts';

const prefixes = Object.values(ID_PREFIXES);

describe('ID_PREFIXES', () => {
  it('covers the 42 identifiers of data model §2', () => {
    expect(prefixes).toHaveLength(42);
    expect(ID_PREFIXES.request).toBe('req');
    expect(ID_PREFIXES.session).toBe('ses');
    expect(ID_PREFIXES.product).toBe('prod');
    expect(ID_PREFIXES.store).toBe('store');
    expect(ID_PREFIXES.cartLine).toBe('cl');
    expect(ID_PREFIXES.shippingRate).toBe('sr');
  });

  it('gives every entity its own prefix', () => {
    expect(new Set(prefixes).size).toBe(prefixes.length);
  });

  it('uses only prefixes the TypeID specification allows', () => {
    for (const prefix of prefixes) {
      expect(prefix).toMatch(/^[a-z]([a-z_]{0,61}[a-z])?$/);
    }
  });

  it('cannot be changed at run time', () => {
    expect(Object.isFrozen(ID_PREFIXES)).toBe(true);
  });
});
