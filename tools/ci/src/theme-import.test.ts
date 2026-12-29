// The starter of the command-line tool stands for a partner's theme.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import type { ThemeFiles } from '@sb/theme-check';
import { describe, expect, it } from 'vitest';

import { importTheme } from './theme-import.ts';

const STARTER = join(import.meta.dirname, '..', '..', '..', 'packages', 'theme-cli', 'starter');

const starter: ThemeFiles = Object.fromEntries(
  readdirSync(STARTER, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .map((path) => [relative(STARTER, path).replaceAll('\\', '/'), readFileSync(path, 'utf8')]),
);

const imported = (files: ThemeFiles, author = "Ana's Studio") => {
  const result = importTheme(files, author);
  if (!result.ok) throw new Error(result.problems.join('\n'));
  return result.theme;
};

describe('importTheme', () => {
  it('makes a package of the submitted files, unchanged', () => {
    const { folder, files, steps } = imported(starter);

    expect(folder).toBe('themes/starter');
    expect(files).toMatchObject(starter);
    expect(JSON.parse(files['package.json'] ?? '')).toMatchObject({
      name: '@sb/theme-starter',
      dependencies: { '@sb/theme-sdk': 'workspace:*' },
    });
    expect(steps.join('\n')).toContain('"@sb/theme-starter": "workspace:*"');
  });

  it('writes what the platform reads: every template and language, and the author', () => {
    const module = imported(starter).files['package.ts'] ?? '';

    expect(module).toContain(String.raw`author: 'Ana\'s Studio'`);
    for (const path of Object.keys(starter).filter((name) => /^(templates|locales)/.test(name))) {
      expect(module).toContain(`from './${path}'`);
    }
    expect(module).not.toContain('migrations');
  });

  it('puts another major beside the first, with its migrations', () => {
    const manifest = JSON.parse(starter['manifest.json'] ?? '') as object;
    const { folder, files } = imported({
      ...starter,
      'manifest.json': JSON.stringify({
        ...manifest,
        version: '2.0.0',
        major: 2,
        migrations: [2],
      }),
      'src/migrations.ts': 'export const migrations = {};\n',
    });

    expect(folder).toBe('themes/starter.v2');
    expect(files['package.ts']).toContain("import { migrations } from './src/migrations.ts';");
    // As the repository's own check of manifests wants it, not as it was sent.
    expect(files['manifest.json']).toContain('\n  "major": 2,\n');
  });

  it('refuses what does not pass the check', () => {
    expect(importTheme({ ...starter, 'src/x.ts': 'eval("1");\n' }, 'Ana')).toMatchObject({
      ok: false,
      problems: [expect.stringContaining('src/x.ts')],
    });
  });
});
