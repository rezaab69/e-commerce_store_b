import { describe, expect, it } from 'vitest';

import { catalogFont, FONT_CATALOG, FONT_IDS, FONT_SCRIPTS, isFontId } from './fonts.ts';

describe('the curated font catalog (P3.8.5)', () => {
  it('names each font once, by an identifier safe in CSS', () => {
    expect(new Set(FONT_IDS).size).toBe(FONT_IDS.length);
    for (const id of FONT_IDS) expect(id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  });

  it('offers a system stack and fonts for every script in both categories', () => {
    for (const category of ['sans-serif', 'serif'] as const) {
      const fonts = FONT_CATALOG.filter((font) => font.category === category);
      expect(fonts.filter((font) => font.system)).toHaveLength(1);
      for (const script of FONT_SCRIPTS) {
        expect(
          fonts.some(
            (font) => !font.system && (font.scripts as readonly string[]).includes(script),
          ),
          `${category} for ${script}`,
        ).toBe(true);
      }
    }
  });

  it('tells a catalog identifier from anything else', () => {
    expect(isFontId('inter')).toBe(true);
    expect(isFontId('Inter')).toBe(false);
    expect(isFontId('comic-sans')).toBe(false);
    expect(isFontId(42)).toBe(false);
    expect(catalogFont('rubik')).toMatchObject({ name: 'Rubik', category: 'sans-serif' });
  });
});
