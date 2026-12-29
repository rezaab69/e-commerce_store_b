// A theme's folder on the developer's machine.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { isThemeFile, type ThemeFiles } from '@sb/theme-check';

/** Where a theme's files are; nothing else of the folder is ever read. */
const PLACES = ['src', 'templates', 'locales'] as const;
const FILES = ['theme.json', 'manifest.json', 'README.md'] as const;

/** Tests and tooling are the developer's own: they are neither checked nor sent. */
const isOwn = (path: string): boolean => /\.(?:test|spec|test-d)\.tsx?$|\.snap$/.test(path);

/** The files that would be submitted. What does not belong in a theme is kept, to be reported. */
export function readThemeFolder(folder: string): ThemeFiles {
  const paths = PLACES.flatMap((place) => {
    const root = join(folder, place);
    if (!existsSync(root)) return [];
    // A link is not followed: it could lead out of the theme.
    return readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
      .map((entry) => relative(folder, join(entry.parentPath, entry.name)).split(sep).join('/'));
  });
  const files = [...FILES.filter((path) => existsSync(join(folder, path))), ...paths.sort()];
  return Object.fromEntries(
    files
      .filter((path) => !isOwn(path))
      // A file that will be refused anyway may be a picture of any size.
      .map((path) => [path, isThemeFile(path) ? readFileSync(join(folder, path), 'utf8') : '']),
  );
}
