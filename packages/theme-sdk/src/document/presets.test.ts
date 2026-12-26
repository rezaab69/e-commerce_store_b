import { applyPatch } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { stylePresetPatch, translatePresets, withStylePreset } from './presets.ts';

const MANIFEST = {
  sections: {
    quote: {
      settings: {
        heading: { kind: 'text' },
        body: { kind: 'richtext' },
        scheme: { kind: 'color_scheme' },
      },
      presets: [
        {
          name: 'sections.quote.name',
          settings: {
            heading: 'placeholders.heading',
            body: 'placeholders.body',
            scheme: 'placeholders.heading',
          },
          blocks: [
            { type: 'person', settings: { name: 'placeholders.name', role: 'Not a key.' } },
            { type: 'gone', settings: { name: 'placeholders.name' } },
          ],
        },
      ],
    },
  },
  blocks: { person: { settings: { name: { kind: 'text' }, role: { kind: 'text' } } } },
} as const;

describe('translatePresets', () => {
  const texts: Readonly<Record<string, string>> = {
    'placeholders.heading': 'Your heading',
    'placeholders.body': 'Tea & <biscuits>',
  };
  const [preset] = translatePresets(MANIFEST, (key) => texts[key] ?? null).sections.quote.presets;

  it('gives text settings the text their key names, formatted text as a paragraph', () => {
    expect(preset.settings).toEqual({
      heading: 'Your heading',
      body: '<p>Tea &amp; &lt;biscuits&gt;</p>',
      // Not a setting that holds text.
      scheme: 'placeholders.heading',
    });
  });

  it('keeps what names no text', () => {
    expect(preset.blocks.map(({ settings }) => settings)).toEqual([
      { name: 'placeholders.name', role: 'Not a key.' },
      { name: 'placeholders.name' },
    ]);
  });
});

describe('style presets', () => {
  const schema = {
    colorText: { kind: 'color' },
    colorAccent: { kind: 'color' },
    radius: { kind: 'range' },
    logo: { kind: 'image' },
    customCss: { kind: 'css' },
  } as const;
  const stored = {
    colorText: '#000000',
    radius: 4,
    logo: { mediaId: 'media_1' },
    customCss: '.a {}',
  };

  it('replace the look and keep the logo, the CSS and what the schema does not know', () => {
    expect(withStylePreset(schema, { ...stored, later: 1 }, { colorAccent: '#ff0000' })).toEqual({
      logo: { mediaId: 'media_1' },
      customCss: '.a {}',
      later: 1,
      colorAccent: '#ff0000',
    });
  });

  it('are one patch, and none when nothing changes', () => {
    const preset = { colorAccent: '#ff0000', radius: 12 };
    const patch = stylePresetPatch(schema, stored, preset);
    const applied = applyPatch(stored, patch ?? []);
    const expected = withStylePreset(schema, stored, preset);
    expect(applied.ok && applied.value.document).toEqual(expected);
    expect(stylePresetPatch(schema, expected, preset)).toBeNull();
  });
});
