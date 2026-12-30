import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { BASE_THEME } from '@sb/theme-base/package';
import { describe, expect, it } from 'vitest';

import { checkTheme } from './check.ts';
import { isThemeFile, type ThemeFiles, themeSubmissionSchema } from './files.ts';
import { formatIssue } from './issues.ts';

const FOLDER = join(import.meta.dirname, '..', '..', '..', 'themes', 'base');

/** The platform's own theme, as a partner would send it. */
const base: ThemeFiles = Object.fromEntries([
  ...readdirSync(FOLDER, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(FOLDER, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
    .filter(isThemeFile)
    .map((path) => [path, readFileSync(join(FOLDER, path), 'utf8')] as const),
  ['theme.json', JSON.stringify({ slug: 'base', name: 'Base', defaultLocale: 'en' })] as const,
]);

const codes = (files: ThemeFiles, previous = null as typeof BASE_THEME.manifest | null) =>
  checkTheme(files, previous).issues.map(({ file, code, detail }) => [file, code, detail]);

/**
 * The base theme with its entry as its only code. Reading all of its code takes most of a check's
 * time, and says nothing of its other files: the first test does so, and `source.test.ts`.
 */
const described: ThemeFiles = Object.fromEntries(
  Object.entries(base).filter(([path]) => !path.startsWith('src/') || path === 'src/theme.tsx'),
);

/** The described theme with a JSON file of it changed. */
function changed(
  path: string,
  change: (value: Record<string, Record<string, unknown>>) => void,
): ThemeFiles {
  const value = JSON.parse(base[path] ?? '') as Record<string, Record<string, unknown>>;
  change(value);
  return { ...described, [path]: JSON.stringify(value) };
}

const own = codes(base);

describe('checkTheme', () => {
  it('finds in the platform’s theme only what a reviewer has allowed it', () => {
    // The base theme shows a map and videos in frames, and says so in its code.
    expect(new Set(own.map(([file]) => file))).toEqual(
      new Set([
        'src/client/countdown.tsx',
        'src/client/on-request-frame.tsx',
        'src/sections/map.tsx',
      ]),
    );
    expect(checkTheme(base).theme).toMatchObject({
      info: { slug: 'base' },
      manifest: { name: 'base', major: 1 },
    });
  });

  it('refuses files that are no part of a theme, before it reads any', () => {
    const files = {
      ...base,
      'package.json': '{}',
      'src/../../x.ts': '',
      'src/logo.png': '',
      '.env': '',
      'src/x.test.ts': '',
    };
    expect(codes(files).map(([file, code]) => [file, code])).toEqual(
      ['.env', 'package.json', 'src/../../x.ts', 'src/logo.png', 'src/x.test.ts'].map((file) => [
        file,
        'file_not_allowed',
      ]),
    );
    expect(checkTheme(files).theme).toBeNull();
  });

  it('refuses a theme that is too large', () => {
    const many = Object.fromEntries(
      Array.from({ length: 301 }, (_, index) => [`src/f${String(index)}.ts`, '']),
    );
    expect(codes(many)).toEqual([['', 'too_many_files', '301']]);
    const long = 'x'.repeat(200_001);
    expect(codes({ 'src/a.ts': long })).toEqual([['src/a.ts', 'too_large', '']]);
    expect(
      themeSubmissionSchema.safeParse({ format: 1, files: { 'src/a.ts': long } }).success,
    ).toBe(false);
    const eight = Object.fromEntries(
      Array.from({ length: 8 }, (_, index) => [`src/f${String(index)}.ts`, long.slice(1)]),
    );
    expect(codes(eight)).toEqual([['', 'too_large', '1600142']]);
  });

  it('names what is missing, or is not what it should be', () => {
    expect(codes({})).toEqual(
      ['theme.json', 'manifest.json', 'src/theme.tsx'].map((file) => [file, 'file_missing', '']),
    );
    expect(codes({ ...described, 'theme.json': '{' })).toContainEqual([
      'theme.json',
      'invalid_json',
      '',
    ]);
    expect(
      codes(changed('theme.json', (info) => Object.assign(info, { slug: 'Base!' }))),
    ).toContainEqual(['theme.json', 'invalid_info', 'slug']);
    expect(
      codes(changed('theme.json', (info) => Object.assign(info, { slug: 'other' }))),
    ).toContainEqual(['theme.json', 'invalid_info', 'slug']);
  });

  it.each([
    [{ major: 2 }, 'invalid_manifest'],
    [{ settings: { width: 5 } }, 'invalid_manifest'],
    [{ sections: null }, 'invalid_manifest'],
    [{ version: '9'.repeat(400) }, 'invalid_manifest'],
    [{ settings: { a: { kind: 'select', label: 'A' } } }, 'text_missing'],
  ])('refuses a manifest that the SDK did not write: %j', (change, expected) => {
    const result = codes(changed('manifest.json', (it) => Object.assign(it, change)));
    expect(result.map(([, code]) => code)).toContain(expected);
  });

  it('asks for the migrations that the manifest names', () => {
    expect(
      codes(changed('manifest.json', (it) => Object.assign(it, { migrations: [2] }))),
    ).toContainEqual(['src/migrations.ts', 'file_missing', '']);
  });

  it('compares the languages, and wants every text that the editor shows', () => {
    const without = changed('locales/fa.json', (catalog) => {
      Reflect.deleteProperty(catalog, 'theme');
    });
    expect(codes(without)).toContainEqual([
      'locales',
      'catalog_mismatch',
      'locales.fa: theme.description is missing',
    ]);
    const label = changed('manifest.json', (it) => {
      Object.assign(it.settings?.logo ?? {}, { label: 'settings.gone' });
    });
    expect(codes(label)).toContainEqual(['locales/en.json', 'text_missing', 'settings.gone']);
    expect(codes({ ...described, 'locales/en.json': '[1]' }).map(([, code]) => code)).toContain(
      'invalid_json',
    );
  });

  it('validates the default templates', () => {
    const empty = { schemaVersion: 1, sections: { a: { type: 'nothing' } }, order: ['a'] };
    const files: Record<string, string> = {
      ...described,
      'templates/index.json': JSON.stringify(empty),
    };
    delete files['templates/product.json'];
    expect(codes(files)).toEqual(
      expect.arrayContaining([
        ['templates/index.json', 'invalid_template', 'unknown_section /sections/a/type'],
        ['templates/product.json', 'file_missing', ''],
      ]),
    );
  });

  it('wants a higher version than the last, that only adds', () => {
    const { manifest } = BASE_THEME;
    expect(codes(base, manifest)).toEqual([
      ...own,
      ['manifest.json', 'version_not_raised', manifest.version],
    ]);
    const next = changed('manifest.json', (it) => {
      Object.assign(it, { version: '1.999.0' });
      Reflect.deleteProperty(it.settings ?? {}, 'logo');
    });
    expect(codes(next, manifest)).toContainEqual([
      'manifest.json',
      'breaking_change',
      'setting_removed /settings/logo',
    ]);
  });
});

describe('formatIssue', () => {
  it('says where, what and which', () => {
    expect(
      formatIssue({ file: 'src/a.ts', line: 3, code: 'global_not_allowed', detail: 'fetch' }),
    ).toBe('src/a.ts:3  Theme code may not use this. (fetch)');
    expect(formatIssue({ file: '', line: null, code: 'too_large', detail: '' })).toBe(
      'theme  The theme is too large.',
    );
  });
});
