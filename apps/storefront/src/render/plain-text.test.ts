import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { charactersOf, excerpt, plainText } from './plain-text.ts';

describe('plainText', () => {
  it('drops tags and keeps the words of every block apart', () => {
    expect(
      plainText('<h2>Warm</h2><p>Brass <strong>desk</strong> lamp.</p><ul><li>E27</li></ul>'),
    ).toBe('Warm Brass desk lamp. E27');
  });

  it('decodes the entities a sanitized document holds', () => {
    expect(
      plainText('<p>Tom &amp; Jerry&nbsp;&lt;3 &quot;caf&#233;&quot; &#x1F4A1; &apos;</p>'),
    ).toBe('Tom & Jerry <3 "café" 💡 \'');
  });

  it('leaves what it does not know as it is', () => {
    expect(plainText('&unknown; &#0; &#x110000; a & b')).toBe('&unknown; &#0; &#x110000; a & b');
  });

  it('is empty for an empty document', () => {
    expect(plainText('<p></p><p> </p>')).toBe('');
  });
});

describe('excerpt', () => {
  it('keeps text that fits', () => {
    expect(excerpt('A brass lamp.', 160)).toBe('A brass lamp.');
  });

  it('cuts after the last whole word that fits', () => {
    expect(excerpt('A brass desk lamp, with a linen shade.', 20)).toBe('A brass desk lamp…');
  });

  it('cuts a single long word where it must', () => {
    expect(excerpt('Donaudampfschifffahrtsgesellschaft', 10)).toBe('Donaudamp…');
  });

  it('counts characters as readers do, not UTF-16 units', () => {
    expect(excerpt('💡💡💡 lamp', 8)).toBe('💡💡💡 lamp');
    expect(charactersOf('👩🏽‍🔧é')).toHaveLength(2);
  });

  it('never exceeds its maximum', () => {
    fc.assert(
      fc.property(
        fc.string({ unit: 'grapheme', maxLength: 300 }),
        fc.integer({ min: 2, max: 200 }),
        (text, max) => {
          expect(charactersOf(excerpt(text, max)).length).toBeLessThanOrEqual(max);
        },
      ),
    );
  });
});
