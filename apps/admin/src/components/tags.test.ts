import { describe, expect, it } from 'vitest';

import { tagsOfText, textOfTags, typedTags } from './tags.ts';

describe('tags between commas', () => {
  it('reads each tag once, whatever its case, with commas of both scripts', () => {
    expect(tagsOfText(' wholesale, vip ,VIP،, چرم، دست‌دوز ')).toEqual([
      'wholesale',
      'vip',
      'چرم',
      'دست‌دوز',
    ]);
    expect(tagsOfText(' , ')).toEqual([]);
  });

  it('tells whole tags from the one being written', () => {
    expect(typedTags('red')).toEqual({ whole: [], draft: 'red' });
    expect(typedTags('red, dark blue, gr')).toEqual({ whole: ['red', 'dark blue'], draft: 'gr' });
    expect(typedTags('red,')).toEqual({ whole: ['red'], draft: '' });
  });

  it('keeps what is being written in the form’s text', () => {
    expect(textOfTags(['a', 'b'])).toBe('a, b');
    expect(textOfTags(['a'], ' b c ')).toBe('a, b c');
    expect(textOfTags([], '  ')).toBe('');
  });
});
