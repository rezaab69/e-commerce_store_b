import { describe, expect, it } from 'vitest';

import { contrastPartners, contrastRatio } from './contrast.ts';

describe('contrast (WCAG 2.2, 1.4.3)', () => {
  it.each([
    ['#000000', '#ffffff', 21],
    ['#FFFFFF', '#ffffff', 1],
    // The gray that just passes on white, and the next one, which does not.
    ['#767676', '#ffffff', 4.54],
    ['#777777', '#ffffff', 4.48],
  ])('of %s on %s is %d', (first, second, ratio) => {
    expect(contrastRatio(first, second)).toBeCloseTo(ratio, 2);
    expect(contrastRatio(second, first)).toBe(contrastRatio(first, second));
  });

  it('is not known for a translucent color or no color', () => {
    expect(contrastRatio('#00000080', '#ffffff')).toBeNull();
    expect(contrastRatio('#ffffff', 'white')).toBeNull();
  });

  it('is checked from both sides of a pair', () => {
    const schema = {
      text: { kind: 'color', contrastWith: ['page', 'card'] },
      page: { kind: 'color' },
      card: { kind: 'color', contrastWith: ['text'] },
      radius: { kind: 'range' },
    };
    expect(contrastPartners(schema, 'text')).toEqual(['page', 'card']);
    expect(contrastPartners(schema, 'page')).toEqual(['text']);
    expect(contrastPartners(schema, 'card')).toEqual(['text']);
    expect(contrastPartners(schema, 'radius')).toEqual([]);
    expect(contrastPartners(schema, 'missing')).toEqual([]);
  });
});
