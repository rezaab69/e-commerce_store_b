// An accepted partner theme becomes a package of this repository (ADR-028, decision 4): its files
// as they were submitted, and beside them what every built-in theme has. A person then registers
// it and opens the pull request, whose checks run its code for the first time.
import { checkTheme, formatIssue, localeOf, templateKeyOf, type ThemeFiles } from '@sb/theme-check';

export interface BuiltInTheme {
  /** Below the repository's root: `themes/aurora`, or `themes/aurora.v2` beside its first major. */
  readonly folder: string;
  readonly files: ThemeFiles;
  /** What is left to do by hand. */
  readonly steps: readonly string[];
}

export type ThemeImport =
  | { readonly ok: true; readonly theme: BuiltInTheme }
  | { readonly ok: false; readonly problems: readonly string[] };

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
const quoted = (text: string): string =>
  `'${text.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;

const CATALOG = 'catalog:';
const WORKSPACE = 'workspace:*';

const packageJson = (name: string, title: string): string =>
  json({
    name,
    version: '0.0.0',
    private: true,
    description: `${title}, a partner's theme (ADR-028).`,
    type: 'module',
    sideEffects: false,
    exports: { '.': './src/theme.tsx', './package': './package.ts' },
    scripts: {
      lint: 'eslint . && sb-theme-manifest src/theme.tsx manifest.json --check',
      manifest: 'sb-theme-manifest src/theme.tsx manifest.json',
      test: 'vitest run --coverage',
      typecheck: 'tsc --noEmit',
    },
    dependencies: { '@sb/theme-sdk': WORKSPACE },
    peerDependencies: { react: CATALOG },
    devDependencies: {
      '@sb/config': WORKSPACE,
      '@sb/theme-base': WORKSPACE,
      ...Object.fromEntries(
        [
          ...['@types/node', '@types/react', '@vitejs/plugin-react', '@vitest/coverage-v8'],
          ...['eslint', 'jsdom', 'react', 'typescript', 'vite', 'vitest'],
        ].map((dependency) => [dependency, CATALOG]),
      ),
    },
  });

function packageModule(
  { slug, name, defaultLocale }: { slug: string; name: string; defaultLocale: string },
  author: string,
  files: ThemeFiles,
  hasMigrations: boolean,
): string {
  const templates = Object.keys(files)
    .flatMap((path) => templateKeyOf(path) ?? [])
    .sort();
  const locales = Object.keys(files)
    .flatMap((path) => localeOf(path) ?? [])
    .sort();
  const imported = (kind: string, keys: readonly string[]) =>
    keys.map(
      (key, index) =>
        `import ${kind}${String(index)} from './${kind}s/${key}.json' with { type: 'json' };`,
    );
  const listed = (kind: string, keys: readonly string[]) =>
    keys.map((key, index) => `    ${quoted(key)}: ${kind}${String(index)},`);
  return `// What the platform reads of this theme without React. Written by \`pnpm themes:import\`.
import type { ThemeManifest, ThemePackage } from '@sb/theme-sdk/document';

${imported('locale', locales).join('\n')}
import manifest from './manifest.json' with { type: 'json' };
${hasMigrations ? "import { migrations } from './src/migrations.ts';\n" : ''}${imported('template', templates).join('\n')}

export const THEME_PACKAGE: ThemePackage = Object.freeze({
  slug: ${quoted(slug)},
  name: ${quoted(name)},
  author: ${quoted(author)},
  // Verified boundary: the manifest is the SDK's own output, checked against the code by lint.
  manifest: manifest as unknown as ThemeManifest,
  templates: Object.freeze({
${listed('template', templates).join('\n')}
  }),
  locales: Object.freeze({
${listed('locale', locales).join('\n')}
  }),
  defaultLocale: ${quoted(defaultLocale)},${hasMigrations ? '\n  migrations,' : ''}
});
`;
}

const CONFIGURATION: ThemeFiles = {
  'eslint.config.js': `import { createThemeConfig } from '@sb/config/eslint';

export default createThemeConfig({ tsconfigRootDir: import.meta.dirname });
`,
  'tsconfig.json': json({
    extends: '@sb/config/tsconfig/react.json',
    compilerOptions: { types: ['node'] },
    include: ['src', 'templates', 'locales', 'package.ts', 'vitest.config.ts'],
  }),
  'vitest.config.ts': `import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      include: ['src'],
      exclude: ['src/**/*.test.{ts,tsx}'],
      reportsDirectory: 'coverage',
      reporter: ['text', 'json-summary'],
      thresholds: { branches: 60, functions: 60, lines: 60, statements: 60 },
    },
  },
});
`,
};

/** The package of an accepted submission; the problems when it no longer passes the check. */
export function importTheme(files: ThemeFiles, author: string): ThemeImport {
  const { issues, theme } = checkTheme(files);
  if (issues.length > 0 || theme === null) {
    return { ok: false, problems: issues.map(formatIssue) };
  }
  const { info, manifest } = theme;
  const { slug, name, defaultLocale } = info;
  const id = manifest.major === 1 ? slug : `${slug}.v${String(manifest.major)}`;
  const packageName = `@sb/theme-${id}`;
  return {
    ok: true,
    theme: {
      folder: `themes/${id}`,
      files: {
        ...files,
        // As `sb-theme-manifest --check` wants it, whatever formatter the partner uses.
        'manifest.json': json(JSON.parse(files['manifest.json'] ?? '')),
        ...CONFIGURATION,
        'package.json': packageJson(packageName, name),
        'package.ts': packageModule(info, author, files, manifest.migrations.length > 0),
        'src/theme.test.tsx': `import { describeTheme } from '@sb/theme-base/testing';

import messages from '../locales/${defaultLocale}.json' with { type: 'json' };
import { THEME_PACKAGE } from '../package.ts';
import { theme } from './theme.tsx';

describeTheme({ theme, package: THEME_PACKAGE, messages });
`,
      },
      steps: [
        `Add "${packageName}": "workspace:*" to apps/api/package.json and apps/storefront/package.json, then pnpm install.`,
        `List it in apps/storefront/next.config.ts (transpilePackages), under '${slug}' in apps/storefront/src/render/themes.ts with major ${String(manifest.major)}, and in the packages of apps/api/src/modules/themes/infrastructure/theme-catalog.ts.`,
        'pnpm format, then pnpm lint, pnpm typecheck and pnpm test for the package.',
        'Open the pull request: its checks run the theme’s code for the first time, without secrets.',
      ],
    },
  };
}
