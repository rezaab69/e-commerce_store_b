import { describe, expect, it } from 'vitest';

import { theme } from '../../test/fixture-theme/theme.tsx';
import type { ThemeInstanceData } from '../definitions.ts';
import { migrateInstance } from './migrate.ts';
import { TEMPLATE_SCHEMA_VERSION, upgradeTemplate } from './template.ts';

describe('upgradeTemplate', () => {
  it('passes a document of the current format through unchanged', () => {
    const document = { schemaVersion: TEMPLATE_SCHEMA_VERSION, sections: {}, order: [] };
    expect(upgradeTemplate(document)).toEqual({ ok: true, value: document });
  });

  it('refuses a format newer than the SDK, or a version that is not a whole number', () => {
    for (const schemaVersion of [2, 0, 1.5, '1', null]) {
      expect(upgradeTemplate({ schemaVersion })).toEqual({
        ok: false,
        error: 'unsupported_schema_version',
      });
    }
  });

  it('leaves values without a version to the validator', () => {
    expect(upgradeTemplate('x')).toEqual({ ok: true, value: 'x' });
    expect(upgradeTemplate({ sections: {} })).toEqual({ ok: true, value: { sections: {} } });
  });

  it('upgrades an older document one version at a time', () => {
    const upgrades = {
      2: ({ order, ...rest }: Readonly<Record<string, unknown>>) => ({
        ...rest,
        sectionOrder: order,
      }),
      3: (document: Readonly<Record<string, unknown>>) => ({ ...document, groups: [] }),
    };
    expect(upgradeTemplate({ schemaVersion: 1, order: ['a'] }, upgrades, 3)).toEqual({
      ok: true,
      value: { schemaVersion: 3, sectionOrder: ['a'], groups: [] },
    });
    expect(upgradeTemplate({ schemaVersion: 2, sectionOrder: [] }, upgrades, 3)).toEqual({
      ok: true,
      value: { schemaVersion: 3, sectionOrder: [], groups: [] },
    });
    expect(upgradeTemplate({ schemaVersion: 1 }, { 3: upgrades[3] }, 3)).toEqual({
      ok: false,
      error: 'unsupported_schema_version',
    });
  });
});

describe('migrateInstance', () => {
  const { manifest, migrations } = theme;
  const template = {
    schemaVersion: 1,
    sections: { hero: { type: 'hero', settings: { height: 50 } } },
    order: ['hero'],
  };

  it('runs the theme’s migrations from the stored major, then validates the result', () => {
    const migrated = migrateInstance(
      { settings: { width: 90, accent: '#000000' }, templates: { index: template } },
      { from: 1, migrations, manifest },
    );
    expect(migrated).toEqual({
      ok: true,
      value: { settings: { pageWidth: 90, accent: '#000000' }, templates: { index: template } },
    });
  });

  it('keeps data of the current major as it is, and still validates it', () => {
    expect(
      migrateInstance({ settings: {}, templates: {} }, { from: 2, migrations, manifest }).ok,
    ).toBe(true);
    expect(
      migrateInstance(
        { settings: { width: 90 }, templates: {} },
        { from: 2, migrations, manifest },
      ),
    ).toEqual({ ok: false, error: [{ in: 'settings', path: '/width', code: 'unknown_setting' }] });
  });

  it('reports what the migration left invalid, by settings or template', () => {
    const result = migrateInstance(
      {
        settings: { width: 50 },
        templates: {
          index: template,
          'group.header': { ...template },
          product: { schemaVersion: 9 },
        },
      },
      { from: 1, migrations, manifest },
    );
    expect(result).toEqual({
      ok: false,
      error: [
        { in: 'settings', path: '/pageWidth', code: 'too_small', params: { minimum: 60 } },
        {
          in: 'group.header',
          path: '/sections/hero/type',
          code: 'section_not_allowed',
          params: { type: 'hero' },
        },
        { in: 'product', path: '/schemaVersion', code: 'unsupported_schema_version' },
      ],
    });
  });

  it('survives a migration that throws, and keeps what the store has from being changed', () => {
    const instance = { settings: { width: 90 }, templates: {} };
    const throwing = () => {
      throw new Error('A mistake of the theme');
    };
    expect(migrateInstance(instance, { from: 1, migrations: { 2: throwing }, manifest })).toEqual({
      ok: false,
      error: [{ in: 'settings', path: '', code: 'migration_failed', params: { to: 2 } }],
    });
    const changing = (given: ThemeInstanceData) => {
      Object.assign(given.settings, { width: 1 });
      return { settings: {}, templates: {} };
    };
    expect(migrateInstance(instance, { from: 1, migrations: { 2: changing }, manifest }).ok).toBe(
      true,
    );
    expect(instance.settings).toEqual({ width: 90 });
  });

  it('refuses a major the theme does not have', () => {
    for (const from of [0, 3, 1.5]) {
      expect(
        migrateInstance({ settings: {}, templates: {} }, { from, migrations, manifest }),
      ).toEqual({
        ok: false,
        error: [{ in: 'settings', path: '', code: 'unsupported_schema_version', params: { from } }],
      });
    }
  });
});
