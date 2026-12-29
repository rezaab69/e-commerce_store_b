// Document migration hooks (storefront §13, THM-015). Two kinds of change move stored designs:
// - the SDK's document format (`schemaVersion`): documents of an older format are upgraded when
//   read, by the upgrades of `template.ts`, as part of validation;
// - a theme's major version: the theme's own migrations convert a store's settings and templates
//   one major at a time, and the result is validated against the new manifest before the merchant
//   reviews it as a draft (P8).
import { err, ok, type Result } from '@sb/core';

import type { ThemeInstanceData, ThemeMigration } from '../definitions.ts';
import type { ThemeManifest } from './manifest.ts';
import {
  type TemplateIssue,
  type TemplateIssueCode,
  validateTemplate,
  validateThemeSettings,
} from './validate.ts';

/** A problem of a migrated instance: in its settings or in one of its templates. */
export interface MigrationIssue extends Omit<TemplateIssue, 'code'> {
  /** `settings`, or the template's key. */
  readonly in: string;
  /** `migration_failed`: the theme's own function threw. */
  readonly code: TemplateIssueCode | 'migration_failed';
}

export interface MigrateInstanceOptions {
  /** The major version the data was written for. */
  readonly from: number;
  /** The theme's migrations, by the major they convert to. */
  readonly migrations: Readonly<Record<number, ThemeMigration>>;
  /** The manifest of the major the data is migrated to. */
  readonly manifest: ThemeManifest;
}

/**
 * Migrates a store's settings and templates to the manifest's major version, one major at a time,
 * then validates the result against that manifest. A major without a migration keeps the data as
 * it is: it must then still validate.
 */
export function migrateInstance(
  instance: ThemeInstanceData,
  { from, migrations, manifest }: MigrateInstanceOptions,
): Result<ThemeInstanceData, readonly MigrationIssue[]> {
  if (!Number.isInteger(from) || from < 1 || from > manifest.major) {
    return err([
      { in: 'settings', path: '', code: 'unsupported_schema_version', params: { from } },
    ]);
  }
  let migrated = instance;
  for (let major = from + 1; major <= manifest.major; major += 1) {
    const migration = migrations[major];
    if (migration === undefined) continue;
    try {
      // A copy: a migration that changes what it is given must not change what the store has.
      migrated = migration(structuredClone(migrated));
    } catch {
      return err([{ in: 'settings', path: '', code: 'migration_failed', params: { to: major } }]);
    }
  }

  const issues: MigrationIssue[] = [];
  const settings = validateThemeSettings(migrated.settings, manifest);
  if (!settings.ok) issues.push(...settings.error.map((issue) => ({ ...issue, in: 'settings' })));
  for (const [key, document] of Object.entries(migrated.templates)) {
    const template = validateTemplate(document, manifest, { key });
    if (!template.ok) issues.push(...template.error.map((issue) => ({ ...issue, in: key })));
  }
  return issues.length === 0 ? ok(migrated) : err(issues);
}
