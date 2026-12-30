// What a first-party theme ships besides its code (storefront §3, §13): its manifest and the
// default template documents a store receives when it installs the theme. The platform reads them
// without React, to fill the theme catalog (P3-WP2).
import { err, ok, type Result } from '@sb/core';

import type { ThemeMigration } from '../definitions.ts';
import type { ThemeManifest } from './manifest.ts';
import { SECTION_GROUPS, TEMPLATE_TYPES } from './template.ts';
import { type TemplateIssue, validateTemplate } from './validate.ts';

export interface ThemePackage {
  /** The catalog's identifier of the theme: its manifest's `name`. */
  readonly slug: string;
  /** How the catalog names it. */
  readonly name: string;
  readonly author: string;
  readonly manifest: ThemeManifest;
  /** A default document for every template type and section group, by template key. */
  readonly templates: Readonly<Record<string, unknown>>;
  /**
   * The theme's text by language, as its `locales`: what an editor shows for the manifest's
   * labels (P3.6.3). A theme without them shows the labels as they are.
   */
  readonly locales?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  /**
   * The theme's `migrations`, by the major version they convert to (storefront §13): how a store's
   * design of an older major becomes one of this. They are plain functions, without React.
   */
  readonly migrations?: Readonly<Record<number, ThemeMigration>>;
  /** The language of `locales` the others fall back to. */
  readonly defaultLocale?: string;
}

export interface ThemePackageIssue {
  /** The template key, or `''` for the package itself. */
  readonly template: string;
  readonly path: string;
  readonly code:
    TemplateIssue['code'] | 'slug_mismatch' | 'missing_template' | 'migrations_mismatch';
}

/**
 * Checks what a theme ships: its slug is its manifest's name, and it has a valid default document
 * for every template type and section group, and for nothing else.
 */
export function checkThemePackage(theme: ThemePackage): Result<void, ThemePackageIssue[]> {
  const issues: ThemePackageIssue[] = [];
  if (theme.slug !== theme.manifest.name) {
    issues.push({ template: '', path: '', code: 'slug_mismatch' });
  }
  const migrations = Object.keys(theme.migrations ?? {}).map(Number);
  if (JSON.stringify(migrations) !== JSON.stringify(theme.manifest.migrations)) {
    issues.push({ template: '', path: '', code: 'migrations_mismatch' });
  }
  const required: readonly string[] = [...TEMPLATE_TYPES, ...SECTION_GROUPS];
  for (const key of required) {
    if (!(key in theme.templates))
      issues.push({ template: key, path: '', code: 'missing_template' });
  }
  for (const [key, document] of Object.entries(theme.templates)) {
    if (!required.includes(key)) {
      issues.push({ template: key, path: '', code: 'invalid_template_key' });
      continue;
    }
    const result = validateTemplate(document, theme.manifest, { key });
    if (!result.ok) {
      issues.push(...result.error.map(({ path, code }) => ({ template: key, path, code })));
    }
  }
  return issues.length === 0 ? ok(undefined) : err(issues);
}
