import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { checkTheme } from '@sb/theme-check';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { readThemeFolder } from './folder.ts';
import { createTheme, slugOf } from './starter.ts';

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'sb-theme-'));
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

describe('slugOf', () => {
  it.each([
    ['My Theme', 'my-theme'],
    ['  2 Moons! ', 'moons'],
    ['aurora', 'aurora'],
    ['پوسته', null],
  ])('of %j is %j', (name, slug) => {
    expect(slugOf(name)).toBe(slug);
  });

  it('is never longer than the platform takes', () => {
    expect(slugOf(`${'a'.repeat(39)} b`)).toBe('a'.repeat(39));
  });
});

describe('createTheme', () => {
  it('starts a theme under its own name, which passes the check as it is', () => {
    createTheme(folder, { slug: 'my-theme', name: 'My Theme' });
    const files = readThemeFolder(folder);
    const { issues, theme } = checkTheme(files);

    expect(issues).toEqual([]);
    expect(theme).toMatchObject({ info: { slug: 'my-theme' }, manifest: { name: 'my-theme' } });
    // The developer's own set-up is no part of what they send.
    expect(Object.keys(files)).not.toContain('package.json');
    expect(JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'))).toMatchObject({
      name: 'my-theme',
      dependencies: { '@sb/theme-sdk': expect.any(String) as string },
    });
  });

  it('writes nothing into a folder that has something in it', () => {
    writeFileSync(join(folder, 'notes.txt'), 'mine');

    expect(() => {
      createTheme(folder, { slug: 'x', name: 'X' });
    }).toThrow('is not empty');
    expect(readThemeFolder(folder)).toEqual({});
  });
});

describe('readThemeFolder', () => {
  it('leaves tests out and keeps what does not belong, without reading it', () => {
    createTheme(folder, { slug: 'x', name: 'X' });
    writeFileSync(join(folder, 'src', 'theme.test.ts'), 'mine');
    writeFileSync(join(folder, 'src', 'logo.png'), 'a picture');
    const files = readThemeFolder(folder);

    expect(files).not.toHaveProperty(['src/theme.test.ts']);
    expect(files['src/logo.png']).toBe('');
  });
});
