import { FONT_CATALOG, FONT_SCRIPTS } from '@sb/contracts';
import { describe, expect, it } from 'vitest';

import { buildFontFaces } from './build-faces.ts';
import { FONT_FACES, fontFaceCss, fontPreloads, fontsInUse, fontStack, scriptOf } from './faces.ts';

describe('the faces of the curated fonts (P3.8.5)', () => {
  it('are what the installed packages hold: run `node scripts/fonts.ts --manifest` after an upgrade', () => {
    expect(FONT_FACES).toEqual(buildFontFaces());
  });

  it('cover exactly the scripts the catalog says each font draws, upright', () => {
    for (const font of FONT_CATALOG) {
      if (font.system) {
        expect(FONT_FACES[font.id]).toBeUndefined();
        continue;
      }
      const upright = new Set(
        (FONT_FACES[font.id] ?? []).filter((face) => face.style === 'normal').map((f) => f.subset),
      );
      const drawn = FONT_SCRIPTS.filter((script) => upright.has(script));
      expect(drawn, font.id).toEqual(FONT_SCRIPTS.filter((s) => font.scripts.includes(s as never)));
    }
  });

  it('are files named after their content, each once', () => {
    const files = Object.values(FONT_FACES)
      .flat()
      .map((face) => face.file);
    expect(new Set(files).size).toBe(files.length);
    for (const file of files) expect(file).toMatch(/^[a-z0-9-]+\.[0-9a-f]{10}\.woff2$/);
  });
});

describe('fonts on a page', () => {
  it('tells the script of a locale', () => {
    expect(scriptOf('en-GB')).toBe('latin');
    expect(scriptOf('ar')).toBe('arabic');
    expect(scriptOf('fa-IR')).toBe('arabic');
    expect(scriptOf('he')).toBe('hebrew');
    expect(scriptOf('uk')).toBe('cyrillic');
    expect(scriptOf('el')).toBe('greek');
    expect(scriptOf('ja')).toBe('latin');
    expect(scriptOf('not a locale')).toBe('latin');
    // Pseudo-localized English, right to left or not.
    expect(scriptOf('ar-XB')).toBe('latin');
    expect(scriptOf('en-XA')).toBe('latin');
  });

  it('stacks a font before the system fonts of its category', () => {
    expect(fontStack('inter', 'latin')).toBe(
      "\"inter\", system-ui, -apple-system, 'Segoe UI', Roboto, 'Noto Sans', sans-serif",
    );
    expect(fontStack('system-serif', 'latin')).toBe(
      "ui-serif, Georgia, Cambria, 'Times New Roman', Times, serif",
    );
    expect(fontStack('Inter, x', 'latin')).toBeNull();
    expect(fontStack(null, 'latin')).toBeNull();
  });

  it('adds the catalog’s font for the store’s script when the chosen one lacks it', () => {
    expect(fontStack('inter', 'arabic')).toMatch(/^"inter", "vazirmatn", system-ui/);
    expect(fontStack('lora', 'hebrew')).toMatch(/^"lora", "frank-ruhl-libre", ui-serif/);
    expect(fontStack('rubik', 'hebrew')).toMatch(/^"rubik", system-ui/);
    // No companion for Greek: the system draws it.
    expect(fontStack('dm-sans', 'greek')).toMatch(/^"dm-sans", system-ui/);
    expect(fontsInUse(['inter', 'inter', 'system-sans', 'nope', 'lora'], 'arabic')).toEqual([
      'inter',
      'vazirmatn',
      'lora',
      'noto-naskh-arabic',
    ]);
  });

  it('declares every face with its range, and preloads the upright face of the store’s script', () => {
    const css = fontFaceCss(['work-sans']);
    const faces = FONT_FACES['work-sans'] ?? [];
    expect(css.split('\n')).toHaveLength(faces.length);
    expect(css).toContain(
      '@font-face{font-family:"work-sans";font-style:normal;font-weight:100 900;font-display:swap;' +
        `src:url(/fonts/${faces.find((f) => f.subset === 'latin' && f.style === 'normal')?.file ?? ''}) format("woff2");` +
        'unicode-range:U+0000-00FF,',
    );
    expect(css).toContain('font-style:italic');
    expect(fontFaceCss([])).toBe('');

    expect(fontPreloads(['inter', 'vazirmatn'], 'arabic')).toEqual([
      `/fonts/${FONT_FACES.vazirmatn?.find((f) => f.subset === 'arabic' && f.style === 'normal')?.file ?? ''}`,
    ]);
    expect(fontPreloads(['inter'], 'latin')).toEqual([
      `/fonts/${FONT_FACES.inter?.find((f) => f.subset === 'latin' && f.style === 'normal')?.file ?? ''}`,
    ]);
  });
});
