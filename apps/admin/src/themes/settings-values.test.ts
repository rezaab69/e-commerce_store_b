import type { SettingsSchemaOf } from '@sb/contracts';
import { describe, expect, it } from 'vitest';

import {
  contrastProblems,
  effectiveValues,
  isChanged,
  labelOf,
  settingProblem,
  storedValues,
  visibleSettings,
} from './settings-values.ts';

const SCHEMA: SettingsSchemaOf = {
  colorAccent: { kind: 'color', label: 'settings.colorAccent', default: '#1d4ed8' },
  colorOutline: { kind: 'color', label: 'Outline' },
  radius: { kind: 'range', label: 'Radius', min: 0, max: 24, step: 2, default: 6 },
  columns: { kind: 'number', label: 'Columns', min: 1, max: 4 },
  showBanner: { kind: 'checkbox', label: 'Banner', default: false },
  bannerText: {
    kind: 'text',
    label: 'Banner text',
    maxLength: 10,
    default: 'Hello',
    visibleIf: { setting: 'showBanner', equals: true },
  },
  logo: { kind: 'image', label: 'Logo' },
  featured: { kind: 'product_list', label: 'Featured', max: 2 },
  menu: { kind: 'menu', label: 'Menu' },
  video: { kind: 'video_url', label: 'Video' },
  weight: {
    kind: 'select',
    label: 'Weight',
    options: [
      { value: '400', label: 'Regular' },
      { value: '700', label: 'Bold' },
    ],
    default: '700',
  },
};

describe('theme settings values (P3.6.3)', () => {
  it('fills every setting from what is stored, then the default, then nothing', () => {
    const values = effectiveValues(SCHEMA, { radius: 12, logo: { mediaId: 'med_1' } });

    expect(values).toMatchObject({
      colorAccent: '#1d4ed8',
      colorOutline: '',
      radius: 12,
      columns: null,
      showBanner: false,
      bannerText: 'Hello',
      logo: { mediaId: 'med_1' },
      featured: [],
      menu: null,
      weight: '700',
    });
  });

  it('applies a style preset over the defaults', () => {
    expect(effectiveValues(SCHEMA, {}, { radius: 20 }).radius).toBe(20);
  });

  it('stores only what differs from the defaults, and nothing for an empty value', () => {
    const values = {
      ...effectiveValues(SCHEMA, {}),
      colorAccent: '#000000',
      radius: 6,
      bannerText: '',
      featured: ['prod_1'],
    };

    expect(storedValues(SCHEMA, values)).toEqual({
      colorAccent: '#000000',
      bannerText: '',
      featured: ['prod_1'],
    });
    expect(storedValues(SCHEMA, effectiveValues(SCHEMA, {}))).toEqual({});
  });

  it('keeps values of settings the theme no longer declares out of the request', () => {
    expect(storedValues(SCHEMA, { ...effectiveValues(SCHEMA, {}), retired: 'x' })).toEqual({});
  });

  it('shows a setting with `visibleIf` only while its sibling has the value', () => {
    const hidden = visibleSettings(
      SCHEMA,
      ['showBanner', 'bannerText'],
      effectiveValues(SCHEMA, {}),
    );
    expect(hidden).toEqual(['showBanner']);
    const shown = visibleSettings(SCHEMA, ['showBanner', 'bannerText'], {
      ...effectiveValues(SCHEMA, {}),
      showBanner: true,
    });
    expect(shown).toEqual(['showBanner', 'bannerText']);
  });

  it('finds the problem of a value before the API does', () => {
    expect(settingProblem(SCHEMA.colorAccent!, '#12345')).toEqual({ code: 'invalid_format' });
    expect(settingProblem(SCHEMA.colorOutline!, '')).toBeNull();
    expect(settingProblem(SCHEMA.radius!, 30)).toEqual({ code: 'too_big', maximum: 24 });
    expect(settingProblem(SCHEMA.radius!, 3)).toEqual({ code: 'not_on_step', step: 2 });
    expect(settingProblem(SCHEMA.columns!, 0)).toEqual({ code: 'too_small', minimum: 1 });
    expect(settingProblem(SCHEMA.columns!, null)).toBeNull();
    expect(settingProblem(SCHEMA.bannerText!, 'x'.repeat(11))).toEqual({
      code: 'too_long',
      maximum: 10,
    });
    expect(settingProblem(SCHEMA.featured!, ['a', 'b', 'c'])).toEqual({
      code: 'too_many',
      maximum: 2,
    });
    expect(settingProblem(SCHEMA.video!, 'https://example.com/v')).toEqual({
      code: 'video_host',
    });
    expect(settingProblem(SCHEMA.video!, 'https://youtu.be/abc')).toBeNull();
  });

  it('reads a label from the theme’s text, or takes it as text', () => {
    const messages = { settings: { colorAccent: 'Accent color' } };
    expect(labelOf(messages, 'settings.colorAccent')).toBe('Accent color');
    expect(labelOf(messages, 'Outline')).toBe('Outline');
    expect(labelOf(messages, 'settings')).toBe('settings');
  });
});

describe('colors that text is read on (P5.3.2)', () => {
  const color = { kind: 'color', label: 'C' } as const;
  const schema = { text: { ...color, contrastWith: ['page', 'card'] }, page: color, card: color };

  it('are compared from both sides of a pair', () => {
    const values = { text: '#777777', page: '#ffffff', card: '#000000' };
    expect(contrastProblems(schema, values, 'text')).toEqual([
      { partner: 'page', ratio: expect.closeTo(4.48, 2) as number },
    ]);
    expect(contrastProblems(schema, values, 'page')).toMatchObject([{ partner: 'text' }]);
    expect(contrastProblems(schema, values, 'card')).toEqual([]);
    expect(contrastProblems(schema, { ...values, page: '' }, 'text')).toEqual([]);
    expect(contrastProblems(schema, {}, 'text')).toEqual([]);
  });
});

describe('resetting a setting (P5.3.1)', () => {
  it('is for one that has a default and holds something else', () => {
    const range = { kind: 'range', label: 'R', min: 0, max: 9, step: 1, default: 6 } as const;
    expect(isChanged(range, 6)).toBe(false);
    expect(isChanged(range, 4)).toBe(true);
    expect(isChanged({ kind: 'text', label: 'T', maxLength: 9 }, 'x')).toBe(false);
  });
});
