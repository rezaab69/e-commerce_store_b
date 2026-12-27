import nextPlugin from '@next/eslint-plugin-next';
import { createReactConfig } from '@sb/config/eslint';
import { defineConfig, globalIgnores } from 'eslint/config';

export default defineConfig(
  globalIgnores(['.next/', 'next-env.d.ts']),
  createReactConfig({ tsconfigRootDir: import.meta.dirname }),
  nextPlugin.configs['core-web-vitals'],
  {
    // Next.js loads these files through their default export.
    files: [
      'src/app/**/{default,error,global-error,layout,loading,not-found,page,template}.tsx',
      'src/app/{robots,sitemap}.ts',
    ],
    rules: { 'no-restricted-exports': 'off' },
  },
);
