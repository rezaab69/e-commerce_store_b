// @ts-check
import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

const CLOCK = 'Inject a Clock instead of reading the system time (engineering standards §3).';
const RANDOM = 'Inject an IdGenerator or a random source instead (engineering standards §3).';
const ENV =
  'Read configuration from the validated environment schema in env.ts (engineering standards §4.2).';

/**
 * The ESLint flat configuration of one workspace package: the recommended JavaScript rules,
 * typescript-eslint's strict and stylistic type-checked presets, and the rules of
 * engineering standards §3.
 *
 * @param {{ tsconfigRootDir: string }} options `tsconfigRootDir` is the directory of the calling
 *   eslint.config.js, normally `import.meta.dirname`.
 */
export function createConfig({ tsconfigRootDir }) {
  return defineConfig(
    globalIgnores(['dist/', 'coverage/', '.turbo/', '.vitest/']),
    {
      linterOptions: {
        reportUnusedDisableDirectives: 'error',
        reportUnusedInlineConfigs: 'error',
      },
    },
    js.configs.recommended,
    tseslint.configs.strictTypeChecked,
    tseslint.configs.stylisticTypeChecked,
    {
      languageOptions: {
        parserOptions: { projectService: true, tsconfigRootDir },
      },
      rules: {
        '@typescript-eslint/consistent-type-exports': [
          'error',
          { fixMixedExportsWithInlineTypeSpecifier: true },
        ],
        '@typescript-eslint/consistent-type-imports': [
          'error',
          { fixStyle: 'inline-type-imports' },
        ],
        '@typescript-eslint/explicit-module-boundary-types': 'error',
        '@typescript-eslint/no-import-type-side-effects': 'error',
        '@typescript-eslint/restrict-template-expressions': [
          'error',
          {
            allowAny: false,
            allowBoolean: false,
            allowNever: false,
            allowNullish: false,
            allowNumber: true,
            allowRegExp: false,
          },
        ],
        '@typescript-eslint/switch-exhaustiveness-check': 'error',
        eqeqeq: ['error', 'always'],
        'no-console': 'error',
        'no-param-reassign': ['error', { props: true }],
        'no-restricted-properties': ['error', { object: 'process', property: 'env', message: ENV }],
        'no-restricted-exports': [
          'error',
          {
            restrictDefaultExports: {
              direct: true,
              named: true,
              defaultFrom: true,
              namedFrom: true,
              namespaceFrom: true,
            },
          },
        ],
        'no-restricted-syntax': [
          'error',
          {
            selector: 'TSEnumDeclaration',
            message: 'Use a string-literal union with an `as const` object instead of an enum.',
          },
          { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: CLOCK },
          {
            selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']",
            message: CLOCK,
          },
          {
            selector: "CallExpression[callee.object.name='Math'][callee.property.name='random']",
            message: RANDOM,
          },
          { selector: 'CallExpression[callee.property.name=/^randomUUID/]', message: RANDOM },
        ],
      },
    },
    {
      // Plain JavaScript (configuration files) is linted without type information.
      files: ['**/*.{js,mjs,cjs}'],
      extends: [tseslint.configs.disableTypeChecked],
      rules: {
        '@typescript-eslint/explicit-module-boundary-types': 'off',
      },
    },
    {
      // Tools load their configuration from a default export, and may read the environment.
      files: ['**/*.config.{js,mjs,cjs,ts,mts}', '**/.dependency-cruiser.{js,mjs,cjs}'],
      rules: {
        'no-restricted-exports': 'off',
        'no-restricted-properties': 'off',
      },
    },
    {
      // The one module of a process that reads its environment (engineering standards §4.2).
      files: ['**/env.ts'],
      rules: {
        'no-restricted-properties': 'off',
      },
    },
    {
      files: ['**/*.test.ts'],
      rules: {
        '@typescript-eslint/no-non-null-assertion': 'off',
      },
    },
  );
}
