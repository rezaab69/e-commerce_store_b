// @vitest-environment jsdom
// The starter passes what the platform's own themes have to pass (storefront §14): whoever starts
// from it starts from a theme that would be accepted.
import { describeTheme } from '@sb/theme-base/testing';
import type { MessageTree } from '@sb/theme-sdk';
import type { ThemeManifest } from '@sb/theme-sdk/document';

import { theme } from '../starter/src/theme.tsx';
import { readThemeFolder } from './folder.ts';
import { STARTER } from './starter.ts';

const files = readThemeFolder(STARTER);
const read = (path: string): unknown => JSON.parse(files[path] ?? '');

/** The JSON files of a folder by their name. */
const inFolder = (folder: string): Record<string, never> =>
  Object.fromEntries(
    Object.keys(files)
      .filter((path) => path.startsWith(`${folder}/`))
      .map((path) => [path.slice(folder.length + 1, -'.json'.length), read(path) as never]),
  );

describeTheme({
  theme,
  package: {
    slug: 'starter',
    name: 'Starter',
    author: 'StoreBuilder',
    manifest: read('manifest.json') as ThemeManifest,
    templates: inFolder('templates'),
    locales: inFolder('locales'),
    defaultLocale: 'en',
  },
  messages: read('locales/en.json') as MessageTree,
});
