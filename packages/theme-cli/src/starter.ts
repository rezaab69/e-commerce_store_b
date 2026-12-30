// The theme that `sb-theme init` copies.
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const STARTER = join(import.meta.dirname, '..', 'starter');

/** What the copy needs to be a package of its own; the starter itself is part of this one. */
function packageOf(slug: string): object {
  return {
    name: slug,
    version: '1.0.0',
    private: true,
    type: 'module',
    scripts: {
      dev: 'sb-theme dev',
      manifest: 'sb-theme manifest',
      check: 'tsc --noEmit && sb-theme check',
      submit: 'sb-theme submit',
    },
    dependencies: { '@sb/theme-sdk': '*', react: '^19.3.0', 'react-dom': '^19.3.0' },
    devDependencies: { '@sb/theme-cli': '*', '@types/react': '^19.2.0', typescript: '^6.0.0' },
  };
}

const COMPILER = {
  compilerOptions: {
    target: 'ES2023',
    lib: ['ES2023', 'DOM', 'DOM.Iterable'],
    module: 'ESNext',
    moduleResolution: 'bundler',
    jsx: 'react-jsx',
    strict: true,
    noUncheckedIndexedAccess: true,
    exactOptionalPropertyTypes: true,
    allowImportingTsExtensions: true,
    resolveJsonModule: true,
    skipLibCheck: true,
    noEmit: true,
  },
  include: ['src', 'locales'],
};

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

/** `my-theme` for "My theme"; `null` when nothing is left of it. */
export function slugOf(name: string): string | null {
  const slug = name
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^[-0-9]+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return slug === '' ? null : slug;
}

/**
 * Copies the starter into `folder` under the theme's own name.
 *
 * @throws {Error} when the folder has something in it already.
 */
export function createTheme(folder: string, { slug, name }: { slug: string; name: string }): void {
  if (existsSync(folder) && readdirSync(folder).length > 0) {
    throw new Error(`${folder} is not empty`);
  }
  cpSync(STARTER, folder, { recursive: true });
  const rename = (path: string, change: (text: string) => string): void => {
    writeFileSync(join(folder, path), change(readFileSync(join(folder, path), 'utf8')));
  };
  rename('src/theme.tsx', (text) => text.replace("name: 'starter'", `name: '${slug}'`));
  rename('manifest.json', (text) => text.replace('"name": "starter"', `"name": "${slug}"`));
  writeFileSync(join(folder, 'theme.json'), json({ slug, name, defaultLocale: 'en' }));
  writeFileSync(join(folder, 'package.json'), json(packageOf(slug)));
  writeFileSync(join(folder, 'tsconfig.json'), json(COMPILER));
  writeFileSync(join(folder, '.gitignore'), 'node_modules\n*.sbtheme.json\n');
}
