import { describe, expect, it } from 'vitest';

import { legalTexts } from './legal.ts';

describe('the legal documents (DAT-003)', () => {
  it('have a title, an introduction and sections with text', () => {
    for (const [name, { intro, sections, title }] of Object.entries(legalTexts('en'))) {
      const texts = [title, intro, ...sections.flatMap((s) => [s.heading, ...s.paragraphs])];
      expect(sections.length, name).toBeGreaterThan(1);
      for (const text of texts) expect(text.trim(), name).not.toBe('');
    }
  });

  it('are in English where there is no translation', () => {
    expect(legalTexts('de-DE')).toBe(legalTexts('en'));
  });
});
