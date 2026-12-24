// The theme tables' rules (data model §3 and §8): the catalog is the platform's, keyed by slug and
// version; every index of a store's tables starts with `store_id`, every reference between them
// is composite with it, and a store has at most one published instance and an instance at most one
// working copy. The migration lint and the integration tests prove the SQL; this proves the
// schema the queries are built from.
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import {
  previewLinks,
  THEME_INSTANCE_ROLES,
  THEME_REVISION_KINDS,
  themeInstances,
  themeRevisions,
  themes,
  themeTemplates,
  themeVersions,
} from './index.ts';

const TENANT_TABLES: readonly PgTable[] = [
  themeInstances,
  themeTemplates,
  themeRevisions,
  previewLinks,
];

describe('the theme tables', () => {
  it('keep the catalog in the platform schema, one theme per slug and one row per version', () => {
    const catalog = getTableConfig(themes);
    const versions = getTableConfig(themeVersions);

    expect([catalog.schema, versions.schema]).toEqual(['platform', 'platform']);
    expect(catalog.columns.find(({ name }) => name === 'slug')?.isUnique).toBe(true);
    expect(
      versions.uniqueConstraints.map(({ columns }) => columns.map(({ name }) => name)),
    ).toContainEqual(['themeId', 'version']);
    expect(versions.checks.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        'theme_versions_status_check',
        'theme_versions_major_check',
        'theme_versions_manifest_check',
      ]),
    );
    expect(catalog.checks.map(({ name }) => name).sort()).toEqual([
      'themes_slug_check',
      'themes_status_check',
    ]);
  });

  it.each(TENANT_TABLES.map((table) => [getTableConfig(table).name, table] as const))(
    '%s indexes and references a store’s rows by store first',
    (_, table) => {
      const config = getTableConfig(table);

      expect(config.schema).toBe('tenant');
      for (const { config: index } of config.indexes) {
        const [first] = index.columns;
        expect(first && 'name' in first ? first.name : null, index.name).toBe('storeId');
      }
      for (const foreignKey of config.foreignKeys) {
        const { columns, foreignColumns, foreignTable } = foreignKey.reference();
        // The catalog is the platform's: an instance names its theme alone.
        if (getTableConfig(foreignTable).schema === 'platform') continue;
        expect(columns[0]?.name).toBe('storeId');
        expect(foreignColumns[0]?.name).toBe('storeId');
      }
    },
  );

  it('allow one published instance per store and one working copy per instance', () => {
    const { indexes, checks } = getTableConfig(themeInstances);
    const partial = indexes.filter(({ config }) => config.unique && config.where !== undefined);

    expect(partial.map(({ config }) => config.name).sort()).toEqual([
      'theme_instances_one_published_per_store_idx',
      'theme_instances_one_working_copy_idx',
    ]);
    expect(checks.map(({ name }) => name)).toContain('theme_instances_working_copy_check');
    expect(THEME_INSTANCE_ROLES).toEqual(['published', 'draft']);
  });

  it('keep one template per key of an instance, and revisions of the declared kinds', () => {
    const templates = getTableConfig(themeTemplates);
    const revisions = getTableConfig(themeRevisions);

    expect(
      templates.uniqueConstraints.map(({ columns }) => columns.map(({ name }) => name)),
    ).toContainEqual(['storeId', 'themeInstanceId', 'key']);
    expect(revisions.checks.map(({ name }) => name)).toContain('theme_revisions_kind_check');
    expect(THEME_REVISION_KINDS).toEqual(['publish', 'autosave', 'manual']);
  });
});
