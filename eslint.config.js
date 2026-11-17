import { createConfig } from '@sb/config/eslint';
import { defineConfig, globalIgnores } from 'eslint/config';

// Lints the files at the repository root. Each workspace package has its own eslint.config.js
// and is linted by `turbo run lint`; `pnpm lint:root` passes this file explicitly so that
// the ignores below keep it out of the packages.
export default defineConfig(
  globalIgnores(['apps/', 'packages/', 'themes/', 'tools/', 'e2e/', 'docs/']),
  createConfig({ tsconfigRootDir: import.meta.dirname }),
);
