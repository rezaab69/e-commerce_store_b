import { createConfig } from '@sb/config/eslint';
import { defineConfig, globalIgnores } from 'eslint/config';

export default defineConfig(
  // The load test runs in k6's JavaScript runtime, not in Node, and is outside the TypeScript
  // project (load/storefront.k6.js).
  globalIgnores(['test-results/', 'playwright-report/', 'load/*.k6.js']),
  createConfig({ tsconfigRootDir: import.meta.dirname }),
);
