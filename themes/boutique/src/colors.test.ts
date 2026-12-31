import { describe, expect, it } from 'vitest';

import { isColorOption, isSizeOption, parseSwatches, swatchOf } from './colors.ts';

const NONE = parseSwatches(null);

describe('the options of a product', () => {
  it('are known by the names merchants give them', () => {
    for (const name of ['Color', ' colour ', 'رنگ', 'رنگ‌بندی', 'COLOR']) {
      expect(isColorOption(name), name).toBe(true);
    }
    // The Arabic letter yeh, as some keyboards write it.
    for (const name of ['Size', 'سایز', 'سايز', 'اندازه']) expect(isSizeOption(name)).toBe(true);
    expect(isColorOption('Material')).toBe(false);
    expect(isSizeOption('Color')).toBe(false);
  });
});

describe('what a color looks like', () => {
  it('is known for common names in English and Persian, however they are spelled', () => {
    expect(swatchOf('Black', NONE)).toBe(swatchOf('مشکی', NONE));
    expect(swatchOf('Navy-Blue', NONE)).toBe('#1e2a4a');
    expect(swatchOf('قهوه‌ای', NONE)).toBe(swatchOf('قهوه ای', NONE));
    expect(swatchOf('مشكي', NONE)).toBe('#1c1a1c');
    expect(swatchOf('Rainy Tuesday', NONE)).toBeNull();
  });

  it('is what the merchant says first', () => {
    const own = parseSwatches('Black = #111111\nگل بهی = #E9A6A6\nnonsense\n= #ffffff\nRed = red');
    expect(swatchOf('black', own)).toBe('#111111');
    expect(swatchOf('گل‌بهی', own)).toBe('#e9a6a6');
    expect(swatchOf('red', own)).toBe('#c1272d');
    expect(own.size).toBe(2);
  });
});
