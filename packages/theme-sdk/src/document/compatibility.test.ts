import { describe, expect, it } from 'vitest';

import { theme } from '../../test/fixture-theme/theme.tsx';
import { breakingChanges, isLaterVersion } from './compatibility.ts';
import type { ThemeManifest } from './manifest.ts';

const { manifest } = theme;

/** The parts of a manifest that the tests change, by name. */
type Draft = Record<'settings' | 'sections' | 'blocks', Record<string, object>>;

/** The manifest as plain data that a test may change, with a later minor version. */
function later(change: (next: Draft) => void = () => undefined): ThemeManifest {
  const next = JSON.parse(JSON.stringify(manifest)) as Draft;
  Object.assign(next, { version: `${String(manifest.major)}.99.0` });
  change(next);
  return next as unknown as ThemeManifest;
}

const setting = (descriptor: object): ThemeManifest => ({
  ...manifest,
  settings: { it: { label: 'It', ...descriptor } as never },
});

const between = (before: object, after: object) =>
  breakingChanges(setting(before), {
    ...setting(after),
    version: `${String(manifest.major)}.99.0`,
  });

describe('versions', () => {
  it.each([
    ['1.2.3', '1.2.4', true],
    ['1.9.0', '1.10.0', true],
    ['1.2.3', '2.0.0', true],
    ['1.2.3', '1.2.3', false],
    ['1.10.0', '1.9.9', false],
    ['2.0.0', '1.99.0', false],
  ])('%s → %s', (previous, next, expected) => {
    expect(isLaterVersion(previous, next)).toBe(expected);
  });
});

describe('breakingChanges (storefront §13)', () => {
  it('finds nothing in the same manifest, and nothing in additions', () => {
    expect(breakingChanges(manifest, manifest)).toEqual([]);
    const more = later((next) => {
      Object.assign(next.settings, { extra: { kind: 'checkbox', label: 'Extra', default: false } });
      Object.assign(next.sections, { extra: { ...next.sections.hero } });
      Object.assign(next.blocks, { extra: { name: 'Extra', settings: {}, limit: null } });
    });
    expect(breakingChanges(manifest, more)).toEqual([]);
  });

  it('wants a later version for any change', () => {
    const changed = { ...later(), version: manifest.version };
    expect(breakingChanges(manifest, { ...changed, stylePresets: [] })).toEqual([
      { path: '/version', code: 'version_not_raised' },
    ]);
  });

  it('leaves another major to its migration', () => {
    const next = { ...later(), major: manifest.major + 1, version: '9.0.0', settings: {} };
    expect(breakingChanges(manifest, next)).toEqual([]);
  });

  it('names what was taken away', () => {
    const less = later((next) => {
      Object.assign(next, { settings: {}, sections: {}, blocks: {}, colorSchemes: null });
    });
    const codes = new Set(breakingChanges(manifest, less).map(({ code }) => code));
    expect(codes).toEqual(
      new Set([
        'setting_removed',
        'section_removed',
        'block_removed',
        ...(manifest.colorSchemes === null ? [] : ['color_scheme_removed']),
      ]),
    );
  });

  it('refuses a setting of another kind, or one that allows less', () => {
    const range = { kind: 'range', min: 0, max: 100, step: 10, default: 50 };
    const select = { kind: 'select', options: [{ value: 'a' }, { value: 'b' }], default: 'a' };
    const is = (code: string) => [{ path: '/settings/it', code }];

    expect(between(range, { ...range, kind: 'number' })).toEqual(is('setting_retyped'));
    expect(between(range, { ...range, max: 90 })).toEqual(is('setting_tightened'));
    expect(between(range, { ...range, min: 10 })).toEqual(is('setting_tightened'));
    expect(between(range, { ...range, step: 20 })).toEqual(is('setting_tightened'));
    // Values are counted from the minimum: 10 would be off the step.
    expect(between(range, { ...range, min: -5 })).toEqual(is('setting_tightened'));
    expect(between(range, { ...range, min: -10, max: 200, step: 5, default: 0 })).toEqual([]);
    expect(between({ kind: 'number' }, { kind: 'number', max: 5 })).toEqual(
      is('setting_tightened'),
    );
    expect(between({ kind: 'number' }, { kind: 'number', step: 1 })).toEqual(
      is('setting_tightened'),
    );
    expect(between({ kind: 'number', min: 1, max: 5, step: 1 }, { kind: 'number' })).toEqual([]);
    expect(between({ kind: 'text', maxLength: 500 }, { kind: 'text', maxLength: 100 })).toEqual(
      is('setting_tightened'),
    );
    expect(between(select, { ...select, options: [{ value: 'a' }] })).toEqual(
      is('setting_tightened'),
    );
    expect(between(select, { ...select, options: [...select.options, { value: 'c' }] })).toEqual(
      [],
    );
  });

  it('refuses sections and blocks that fit in fewer places', () => {
    const path = '/sections/hero';
    const section = (changes: object) =>
      later((next) => {
        Object.assign(next.sections.hero ?? {}, changes);
      });
    const tight = [{ path, code: 'section_tightened' }];
    const before = section({ blocks: ['text'], maxBlocks: 4, maxPerTemplate: 2, templates: null });
    const after = (changes: object) => ({
      ...section({
        blocks: ['text'],
        maxBlocks: 4,
        maxPerTemplate: 2,
        templates: null,
        ...changes,
      }),
      version: `${String(manifest.major)}.100.0`,
    });

    expect(breakingChanges(before, after({ blocks: [] }))).toEqual(tight);
    expect(breakingChanges(before, after({ maxBlocks: 3 }))).toEqual(tight);
    expect(breakingChanges(before, after({ maxPerTemplate: 1 }))).toEqual(tight);
    expect(breakingChanges(before, after({ templates: ['index'] }))).toEqual(tight);
    expect(breakingChanges(before, after({ maxBlocks: null, maxPerTemplate: null }))).toEqual([]);
    const inGroup = section({ templates: ['index', 'group.footer'] });
    expect(
      breakingChanges(inGroup, {
        ...section({ templates: null }),
        version: `${String(manifest.major)}.100.0`,
      }),
    ).toEqual(tight);

    const blocks = later((next) => {
      Object.assign(next.blocks.button ?? {}, { limit: 1 });
    });
    expect(breakingChanges(manifest, blocks)).toEqual([
      { path: '/blocks/button', code: 'block_tightened' },
    ]);
  });
});
