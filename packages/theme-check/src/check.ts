// The whole check of a theme's files: static, so that the platform can run it on an upload
// (ADR-028, decision 2), and the same on a partner's machine.
import {
  breakingChanges,
  catalogKeys,
  checkCatalogs,
  checkThemePackage,
  isLaterVersion,
  type MessageTree,
  type ThemeManifest,
  themeTextKeys,
} from '@sb/theme-sdk/document';
import { z } from 'zod';

import {
  ENTRY_FILE,
  INFO_FILE,
  isSource,
  isThemeFile,
  localeOf,
  MANIFEST_FILE,
  MIGRATIONS_FILE,
  submissionSize,
  templateKeyOf,
  THEME_LIMITS,
  type ThemeFiles,
  type ThemeInfo,
  themeInfoSchema,
} from './files.ts';
import type { ThemeIssue, ThemeIssueCode } from './issues.ts';
import { readManifest } from './manifest.ts';
import { checkSource } from './source.ts';

/** What the theme says of itself, once its files can be read. */
export interface CheckedTheme {
  readonly info: ThemeInfo;
  readonly manifest: ThemeManifest;
}

export interface ThemeReport {
  /** Empty: the theme may be submitted. */
  readonly issues: readonly ThemeIssue[];
  readonly theme: CheckedTheme | null;
}

/** Enough to work with; a theme with more has the same mistake many times. */
const ISSUES_MAX = 200;

/** The name a theme gives itself, read before anything is checked; `null` when it has none. */
export function themeSlugOf(files: ThemeFiles): string | null {
  try {
    const info = themeInfoSchema.safeParse(JSON.parse(files[INFO_FILE] ?? ''));
    return info.success ? info.data.slug : null;
  } catch {
    return null;
  }
}

const messageTree: z.ZodType<MessageTree> = z.lazy(() =>
  z.record(z.string(), z.union([z.string(), messageTree])),
);

export function checkTheme(
  files: ThemeFiles,
  /** The manifest of the last version of this theme that was accepted, if there is one. */
  previous: ThemeManifest | null = null,
): ThemeReport {
  const issues: ThemeIssue[] = [];
  const add = (file: string, code: ThemeIssueCode, detail = ''): void => {
    issues.push({ file, line: null, code, detail });
  };
  const report = (theme: CheckedTheme | null): ThemeReport => ({
    issues: issues.slice(0, ISSUES_MAX),
    theme,
  });

  const paths = Object.keys(files).sort();
  const total = submissionSize(files);
  if (paths.length > THEME_LIMITS.files) add('', 'too_many_files', String(paths.length));
  if (total > THEME_LIMITS.total) add('', 'too_large', String(total));
  for (const path of paths) {
    if (!isThemeFile(path)) add(path, 'file_not_allowed');
    if ((files[path] ?? '').length > THEME_LIMITS.file) add(path, 'too_large');
    // Not text, and what a database refuses to store.
    if ((files[path] ?? '').includes('\0')) add(path, 'file_not_allowed', 'NUL');
  }
  // What is far too large, or not a theme at all, is not read any further.
  if (issues.length > 0) return report(null);

  const json = new Map<string, unknown>();
  for (const path of paths.filter((name) => name.endsWith('.json'))) {
    try {
      json.set(path, JSON.parse(files[path] ?? ''));
    } catch {
      add(path, 'invalid_json');
    }
  }
  for (const path of paths.filter(isSource)) issues.push(...checkSource(files, path));

  const required = [INFO_FILE, MANIFEST_FILE, ENTRY_FILE].filter((path) => !paths.includes(path));
  for (const path of required) add(path, 'file_missing');
  if (!json.has(INFO_FILE) || !json.has(MANIFEST_FILE)) return report(null);

  const info = themeInfoSchema.safeParse(json.get(INFO_FILE));
  if (!info.success) add(INFO_FILE, 'invalid_info', info.error.issues[0]?.path.join('.'));
  const read = readManifest(json.get(MANIFEST_FILE));
  if ('problem' in read) add(MANIFEST_FILE, 'invalid_manifest', read.problem);
  if (!info.success || 'problem' in read) return report(null);
  const { manifest } = read;
  const theme = { info: info.data, manifest };

  const { slug, name, defaultLocale } = info.data;
  if (manifest.migrations.length > 0 && !paths.includes(MIGRATIONS_FILE)) {
    add(MIGRATIONS_FILE, 'file_missing');
  }
  const catalogs: Record<string, MessageTree> = {};
  for (const [path, value] of json) {
    const locale = localeOf(path);
    if (locale === null) continue;
    const catalog = messageTree.safeParse(value);
    if (catalog.success) catalogs[locale] = catalog.data;
    else add(path, 'invalid_json', catalog.error.issues[0]?.path.join('.'));
  }
  for (const problem of checkCatalogs(catalogs, defaultLocale)) {
    add('locales', 'catalog_mismatch', problem);
  }
  const known = new Set(catalogKeys(catalogs[defaultLocale] ?? {}));
  const missing = [...new Set(themeTextKeys(manifest))].filter((key) => !known.has(key));
  for (const key of missing) add(`locales/${defaultLocale}.json`, 'text_missing', key);

  const templates = Object.fromEntries(
    [...json].flatMap(([path, value]) => {
      const key = templateKeyOf(path);
      return key === null ? [] : [[key, value] as const];
    }),
  );
  try {
    const checked = checkThemePackage({
      slug,
      name,
      author: '',
      manifest,
      templates,
      // The functions are code, which nothing here runs: only that they are there is known.
      migrations: Object.fromEntries(manifest.migrations.map((major) => [major, (it) => it])),
    });
    for (const { template, path, code } of checked.ok ? [] : checked.error) {
      if (code === 'slug_mismatch') add(INFO_FILE, 'invalid_info', 'slug');
      else if (code === 'missing_template') add(`templates/${template}.json`, 'file_missing');
      else add(`templates/${template}.json`, 'invalid_template', `${code} ${path}`.trim());
    }
  } catch {
    // Validation trusts the manifest's settings, which only the SDK's own output deserves.
    add(MANIFEST_FILE, 'invalid_manifest', 'settings');
  }

  if (previous !== null) {
    if (!isLaterVersion(previous.version, manifest.version)) {
      add(MANIFEST_FILE, 'version_not_raised', previous.version);
    }
    for (const { path, code } of breakingChanges(previous, manifest)) {
      if (code !== 'version_not_raised') add(MANIFEST_FILE, 'breaking_change', `${code} ${path}`);
    }
  }
  return report(theme);
}
