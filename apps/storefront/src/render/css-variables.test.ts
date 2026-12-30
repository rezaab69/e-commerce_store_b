import { s } from '@sb/theme-sdk';
import type { SettingsManifest } from '@sb/theme-sdk/document';
import { describe, expect, it } from 'vitest';

import { cssVariables, fontSettings } from './css-variables.ts';
import { variableName } from '@sb/theme-sdk/runtime';

const SCHEMA: SettingsManifest = {
  colorBackground: s.color({ label: 'Background', default: '#ffffff' }),
  pageWidth: s.range({ label: 'Width', min: 60, max: 120, unit: 'rem', default: 80 }),
  columns: s.number({ label: 'Columns', min: 1, max: 6 }),
  bodyFont: s.font({ label: 'Font' }),
  density: s.select({ label: 'Density', options: ['compact', 'roomy'], default: 'roomy' }),
  alignment: s.alignment({ label: 'Alignment' }),
  rounded: s.checkbox({ label: 'Rounded' }),
  heading: s.text({ label: 'Heading', default: 'Hello' }),
  logo: s.image({ label: 'Logo' }),
};

describe('variableName', () => {
  it('turns a setting key into a custom property of the theme', () => {
    expect(variableName('colorBackground')).toBe('--sb-color-background');
    expect(variableName('pageWidth')).toBe('--sb-page-width');
    expect(variableName('x')).toBe('--sb-x');
  });
});

describe('cssVariables', () => {
  it('emits the settings a style can use, with their units', () => {
    expect(
      cssVariables(
        SCHEMA,
        {
          colorBackground: '#fafafa',
          pageWidth: 90,
          columns: 3,
          bodyFont: 'inter',
          density: 'compact',
          alignment: 'center',
          rounded: true,
          heading: 'Hello',
          logo: null,
        },
        'latin',
      ),
    ).toEqual({
      '--sb-color-background': '#fafafa',
      '--sb-page-width': '90rem',
      '--sb-columns': '3',
      '--sb-body-font':
        "\"inter\", system-ui, -apple-system, 'Segoe UI', Roboto, 'Noto Sans', sans-serif",
      '--sb-density': 'compact',
      '--sb-alignment': 'center',
      '--sb-rounded': '1',
    });
  });

  it('leaves out what is empty, and anything that could break out of a declaration', () => {
    expect(
      cssVariables(
        SCHEMA,
        {
          colorBackground: 'red; background: url(//evil)',
          pageWidth: Number.NaN,
          columns: '3',
          bodyFont: 'inter", serif',
          density: 'compact}body{display:none',
          alignment: null,
          rounded: 'yes',
        },
        'latin',
      ),
    ).toEqual({});
    // A token, but no font of the curated catalog (P3.8.5).
    expect(cssVariables(SCHEMA, { bodyFont: 'comic-sans' }, 'latin')).toEqual({});
  });

  it('stacks the catalog’s font for the store’s script after a font that lacks it', () => {
    expect(cssVariables(SCHEMA, { bodyFont: 'inter' }, 'arabic')['--sb-body-font']).toMatch(
      /^"inter", "vazirmatn", system-ui/,
    );
  });

  it('lists the values of the settings that choose a font', () => {
    expect(fontSettings(SCHEMA, { bodyFont: 'lora', heading: 'inter' })).toEqual(['lora']);
  });

  it('drops a unit the theme should not have declared', () => {
    const schema: SettingsManifest = {
      gap: s.range({ label: 'Gap', min: 0, max: 10, unit: 'px;color:red', default: 2 }),
    };
    expect(cssVariables(schema, { gap: 4 }, 'latin')).toEqual({ '--sb-gap': '4' });
  });
});
