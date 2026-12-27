import { describe, expect, it } from 'vitest';

import { legalTexts } from './legal.ts';

describe('the legal documents (DAT-003)', () => {
  it.each(['en', 'fa'])('have a title, an introduction and sections with text in %s', (locale) => {
    for (const [name, { intro, sections, title }] of Object.entries(legalTexts(locale))) {
      const texts = [title, intro, ...sections.flatMap((s) => [s.heading, ...s.paragraphs])];
      expect(sections.length, name).toBeGreaterThan(1);
      for (const text of texts) expect(text.trim(), name).not.toBe('');
    }
  });

  it('have the same sections in every language', () => {
    const shape = (locale: string) =>
      Object.entries(legalTexts(locale)).map(([name, { sections }]) => [
        name,
        sections.map(({ paragraphs }) => paragraphs.length),
      ]);
    expect(shape('fa-IR')).toEqual(shape('en'));
  });

  it('are in English where there is no translation', () => {
    expect(legalTexts('de-DE')).toBe(legalTexts('en'));
  });
});
