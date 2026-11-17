import { createConfig } from '@sb/config/eslint';
import { defineConfig } from 'eslint/config';

export default defineConfig(createConfig({ tsconfigRootDir: import.meta.dirname }), {
  rules: {
    // NestJS modules are classes whose only content is their decorator.
    '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }],
  },
});
