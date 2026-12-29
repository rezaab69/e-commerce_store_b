import { describe, expect, it } from 'vitest';

import type { ThemeManifest } from '@sb/theme-sdk/document';

import { formatThemeProblems, themeProblems } from './themes.ts';

const manifest = (version: string, settings: object = {}, name = 'base'): ThemeManifest =>
  ({
    name,
    version,
    major: Number(version.split('.')[0]),
    settings,
    sections: {},
    blocks: {},
    colorSchemes: null,
  }) as unknown as ThemeManifest;

const WIDTH = { width: { kind: 'range', label: 'Width', min: 0, max: 10, step: 1, default: 5 } };

describe('themeProblems (storefront §13)', () => {
  it('lets a theme stay, grow and arrive', () => {
    const before = [manifest('1.0.0')];
    expect(themeProblems(before, before)).toEqual([]);
    expect(themeProblems(before, [manifest('1.1.0', WIDTH), manifest('1.0.0', {}, 'new')])).toEqual(
      [],
    );
  });

  it('refuses a minor version that takes something away', () => {
    expect(themeProblems([manifest('1.0.0', WIDTH)], [manifest('1.1.0')])).toEqual([
      { theme: 'base 1', path: '/settings/width', code: 'setting_removed' },
    ]);
  });

  it('wants the major that stores are on to stay beside the next', () => {
    const before = [manifest('1.0.0', WIDTH)];
    expect(themeProblems(before, [...before, manifest('2.0.0')])).toEqual([]);
    const problems = themeProblems(before, [manifest('2.0.0')]);
    expect(problems).toEqual([{ theme: 'base 1', path: '', code: 'major_removed' }]);
    expect(formatThemeProblems(problems)).toMatch(/^base 1 {2}this major version is no longer/);
  });
});
