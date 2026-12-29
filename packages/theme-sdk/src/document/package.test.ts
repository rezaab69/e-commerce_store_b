import { omit } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { theme } from '../../test/fixture-theme/theme.tsx';
import type { ThemeInstanceData } from '../definitions.ts';
import { checkThemePackage, type ThemePackage } from './package.ts';
import { emptyTemplate, SECTION_GROUPS, TEMPLATE_TYPES } from './template.ts';

const templates = Object.fromEntries(
  [...TEMPLATE_TYPES, ...SECTION_GROUPS].map((key) => [key, emptyTemplate()]),
);
const valid: ThemePackage = {
  slug: 'fixture',
  name: 'Fixture',
  author: 'StoreBuilder',
  manifest: theme.manifest,
  migrations: theme.migrations,
  templates,
};

describe('checkThemePackage', () => {
  it('accepts a theme with a valid default for every template type and group', () => {
    expect(checkThemePackage(valid)).toEqual({ ok: true, value: undefined });
  });

  it('wants the migrations that its manifest names, and no other', () => {
    const mismatch = { template: '', path: '', code: 'migrations_mismatch' };
    expect(checkThemePackage(omit(valid, ['migrations']))).toEqual({
      ok: false,
      error: [mismatch],
    });
    const migrations = { ...theme.migrations, 3: (instance: ThemeInstanceData) => instance };
    expect(checkThemePackage({ ...valid, migrations })).toEqual({ ok: false, error: [mismatch] });
  });

  it('reports a wrong slug, missing and unknown templates, and invalid documents', () => {
    const result = checkThemePackage({
      ...valid,
      slug: 'other',
      templates: {
        ...omit(templates, ['index']),
        checkout: emptyTemplate(),
        'group.header': { schemaVersion: 1, sections: { a: { type: 'hero' } }, order: ['a'] },
      },
    });
    expect(result).toEqual({
      ok: false,
      error: [
        { template: '', path: '', code: 'slug_mismatch' },
        { template: 'index', path: '', code: 'missing_template' },
        { template: 'group.header', path: '/sections/a/type', code: 'section_not_allowed' },
        { template: 'checkout', path: '', code: 'invalid_template_key' },
      ],
    });
  });
});
