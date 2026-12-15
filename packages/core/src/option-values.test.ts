import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { optionFilterValue, parseOptionFilterValue } from './option-values.ts';

describe('an option value as filters name it', () => {
  it('escapes the name, so the first unescaped colon separates it from the value', () => {
    const odd = optionFilterValue('Fit: slim \\ wide', 'a:b');

    expect(odd).toBe('Fit\\: slim \\\\ wide:a:b');
    expect(parseOptionFilterValue(odd)).toEqual({ name: 'Fit: slim \\ wide', value: 'a:b' });
    expect(parseOptionFilterValue(' Size : L ')).toEqual({ name: 'Size', value: 'L' });
  });

  it('reads back every name and value it writes, trimmed', () => {
    const text = fc.string({ minLength: 1 }).filter((value) => value.trim() !== '');
    fc.assert(
      fc.property(text, text, (name, value) => {
        expect(parseOptionFilterValue(optionFilterValue(name, value))).toEqual({
          name: name.trim(),
          value: value.trim(),
        });
      }),
    );
  });

  it.each([
    ['no separator', 'Red'],
    ['no option', ':Red'],
    ['no value', 'Color: '],
    ['only an escaped separator', 'Color\\:Red'],
    ['a trailing escape', 'Color\\'],
  ])('is nothing with %s', (_, text) => {
    expect(parseOptionFilterValue(text)).toBeNull();
  });
});
