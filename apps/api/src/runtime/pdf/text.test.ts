import { describe, expect, it } from 'vitest';

import { linesOf, piecesOf } from './text.ts';

const face = (character: string) => (/\p{Script=Arabic}/u.test(character) ? 'arabic' : 'latin');
const seen = (line: string, direction: 'ltr' | 'rtl' = 'ltr') =>
  piecesOf(line, direction, face).map(({ text }) => text);

describe('a line as it is drawn (P6.7.1)', () => {
  it('keeps text from left to right as it is', () => {
    expect(piecesOf('Lamp (blue) 12', 'ltr', face)).toEqual([
      { text: 'Lamp (blue) 12', face: 'latin' },
    ]);
    expect(piecesOf('', 'ltr', face)).toEqual([]);
  });

  it('puts what comes first on the right in a language read from there', () => {
    // Seen from left to right: the city, the space, the name.
    expect(seen('علی 12', 'rtl')).toEqual(['12', ' ', 'علی']);
    expect(seen('علی Lamp رضا', 'rtl')).toEqual(['رضا', ' ', 'Lamp', ' ', 'علی']);
  });

  it('keeps numbers readable in digits a font would turn', () => {
    // The font turns it once more: the reader sees ۱۲۳.
    expect(seen('شماره ۱۲۳', 'rtl')[0]).toBe('۳۲۱');
    expect(seen('۱۲۳', 'rtl')).toEqual(['۳۲۱']);
  });

  it('mirrors brackets around text from right to left', () => {
    expect(seen('(علی)', 'rtl')).toEqual(['(', 'علی', ')']);
  });
});

describe('the lines of a text', () => {
  const measure = (text: string) => text.length;

  it('break at spaces, and keep its own breaks', () => {
    expect(linesOf('one two three\nfour', 8, measure)).toEqual(['one two', 'three', 'four']);
    expect(linesOf('a\n\nb', 8, measure)).toEqual(['a', '', 'b']);
  });

  it('break a word that is wider than the line, between what readers see as letters', () => {
    expect(linesOf('see abcdefghij', 5, measure)).toEqual(['see', 'abcde', 'fghij']);
    expect(linesOf('👩‍👩‍👧👩‍👩‍👧', 8, measure)).toEqual(['👩‍👩‍👧', '👩‍👩‍👧']);
  });
});
