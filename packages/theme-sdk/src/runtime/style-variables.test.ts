import { describe, expect, it } from 'vitest';

import type { SettingsManifest } from '../document/manifest.ts';
import { s } from '../index.ts';
import { styleSettings, styleValue, styleVariables, variableName } from './style-variables.ts';

const SCHEMA: SettingsManifest = {
  colorBackground: s.color({ label: 'Background', default: '#ffffff' }),
  pageWidth: s.range({ label: 'Width', min: 60, max: 120, unit: 'rem', default: 80 }),
  columns: s.number({ label: 'Columns', min: 1, max: 6 }),
  density: s.select({ label: 'Density', options: ['compact', 'roomy'], default: 'roomy' }),
  alignment: s.alignment({ label: 'Alignment' }),
  rounded: s.checkbox({ label: 'Rounded' }),
  bodyFont: s.font({ label: 'Font' }),
  heading: s.text({ label: 'Heading', default: 'Hello' }),
  logo: s.image({ label: 'Logo' }),
};

describe('variableName', () => {
  it('writes a setting key as a custom property of the theme', () => {
    expect(variableName('colorBackground')).toBe('--sb-color-background');
    expect(variableName('x')).toBe('--sb-x');
  });
});

describe('styleVariables', () => {
  it('gives the settings that are style, with their units, and no content', () => {
    const settings = {
      colorBackground: '#fafafa80',
      pageWidth: 90,
      columns: 0,
      density: 'compact',
      alignment: 'center',
      rounded: false,
      bodyFont: 'inter',
      heading: 'Hello',
      logo: null,
    };

    expect(styleVariables(SCHEMA, settings)).toEqual({
      '--sb-color-background': '#fafafa80',
      '--sb-page-width': '90rem',
      '--sb-columns': '0',
      '--sb-density': 'compact',
      '--sb-alignment': 'center',
      '--sb-rounded': '0',
    });
  });

  it('leaves out what is empty', () => {
    expect(styleVariables(SCHEMA, {})).toEqual({});
  });
});

describe('styleValue', () => {
  it.each([
    ['colorBackground', 'red; background: url(//evil)'],
    ['colorBackground', '#fff'],
    ['pageWidth', '90'],
    ['pageWidth', Number.NaN],
    ['columns', Number.POSITIVE_INFINITY],
    ['density', 'compact}body{display:none'],
    ['alignment', 3],
    ['rounded', 'yes'],
  ])('has no value of %s for %s, which is unsafe or of another kind', (key, value) => {
    const descriptor = SCHEMA[key];
    if (descriptor === undefined) throw new Error(key);
    expect(styleValue(descriptor, value)).toBeNull();
  });

  it('drops a unit that is none', () => {
    const gap = s.range({ label: 'Gap', min: 0, max: 10, unit: 'px;color:red', default: 2 });
    expect(styleValue(gap, 4)).toBe('4');
  });
});

describe('styleSettings', () => {
  it('keeps the settings that the browser can make variables of', () => {
    expect(Object.keys(styleSettings(SCHEMA))).toEqual([
      'colorBackground',
      'pageWidth',
      'columns',
      'density',
      'alignment',
      'rounded',
    ]);
  });
});
