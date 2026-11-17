import { createConfig } from '@sb/config/eslint';
import { defineConfig, globalIgnores } from 'eslint/config';

export default defineConfig(
  globalIgnores(['test-results/', 'playwright-report/']),
  createConfig({ tsconfigRootDir: import.meta.dirname }),
);
