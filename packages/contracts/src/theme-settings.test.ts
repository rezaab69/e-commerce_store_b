import { describe, expect, it } from 'vitest';

import {
  ManifestSettings,
  SETTING_KINDS,
  SettingDescriptor,
  settingGroups,
} from './theme-settings.ts';

describe('setting descriptors (P3.6.3)', () => {
  it('reads every kind a theme declares, with its constraints', () => {
    expect(SETTING_KINDS).toHaveLength(27);
    expect(
      SettingDescriptor.parse({
        kind: 'range',
        label: 'settings.radius',
        group: 'layout',
        min: 0,
        max: 24,
        step: 2,
        unit: 'px',
        default: 6,
      }),
    ).toMatchObject({ kind: 'range', min: 0, max: 24, step: 2 });
    expect(
      SettingDescriptor.parse({
        kind: 'select',
        label: 'Weight',
        options: [{ value: '400', label: 'Regular' }],
        default: '400',
        visibleIf: { setting: 'showTitle', equals: true },
      }),
    ).toMatchObject({ visibleIf: { setting: 'showTitle', equals: true } });
    expect(SettingDescriptor.parse({ kind: 'product_list', label: 'Products', max: 12 })).toEqual({
      kind: 'product_list',
      label: 'Products',
      max: 12,
    });
    expect(SettingDescriptor.parse({ kind: 'app_block', label: 'Block' })).toEqual({
      kind: 'app_block',
      label: 'Block',
    });
  });

  it('refuses a kind it does not know, so that an editor never guesses', () => {
    expect(SettingDescriptor.safeParse({ kind: 'slider', label: 'x' }).success).toBe(false);
    expect(SettingDescriptor.safeParse({ kind: 'range', label: 'x', min: 0 }).success).toBe(false);
  });

  it('reads the parts of a manifest a settings form needs, and groups settings in order', () => {
    const manifest = ManifestSettings.parse({
      manifestVersion: 1,
      name: 'Base',
      settings: {
        colorText: { kind: 'color', label: 'Text', group: 'colors', default: '#111111' },
        logo: { kind: 'image', label: 'Logo' },
        colorAccent: { kind: 'color', label: 'Accent', group: 'colors', default: '#1d4ed8' },
        radius: {
          kind: 'range',
          label: 'Radius',
          group: 'layout',
          min: 0,
          max: 4,
          step: 1,
          default: 2,
        },
      },
      stylePresets: [{ name: 'Classic', settings: {} }],
      colorSchemes: ['default', 'inverse'],
      sections: {},
    });

    expect(settingGroups(manifest.settings)).toEqual([
      { group: 'colors', keys: ['colorText', 'colorAccent'] },
      { group: null, keys: ['logo'] },
      { group: 'layout', keys: ['radius'] },
    ]);
    expect(manifest.colorSchemes).toEqual(['default', 'inverse']);
  });
});
