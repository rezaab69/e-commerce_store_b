// @ts-check
import eslintReact from '@eslint-react/eslint-plugin';
import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

const CLOCK = 'Inject a Clock instead of reading the system time (engineering standards §3).';
const RANDOM = 'Inject an IdGenerator or a random source instead (engineering standards §3).';
const ENV =
  'Read configuration from the validated environment schema in env.ts (engineering standards §4.2).';
const TEXT =
  'User-facing text comes from the ICU message catalogs in @sb/i18n (engineering standards §7.3).';
const LOGICAL =
  'Use logical utilities (ms-, me-, ps-, pe-, start-, end-, text-start, border-s, rounded-s) ' +
  'so the layout mirrors in right-to-left locales (UX §10).';

const MONEY =
  'Compute amounts with @sb/pricing: no arithmetic on amount fields elsewhere (engineering ' +
  'standards §3, ADR-011).';

const THEME_IMPORTS =
  'A theme imports only @sb/theme-sdk (and @sb/theme-sdk/client in client components), React ' +
  'and its own files (engineering standards §1, storefront §3): the SDK is the whole of what ' +
  'themes may rely on.';

/**
 * The imports a theme may make (P3.1.6): `@sb/theme-sdk` (its main entry, and `/client` for its
 * client components since P3-WP7; not `/document` or `/runtime`), `react`, `react-dom`, and
 * relative paths. `no-restricted-imports` refuses every other import, export-from and type import;
 * dependency-cruiser checks the resolved files too.
 */
export const THEME_IMPORT_RESTRICTIONS = {
  patterns: [
    {
      regex: '^(?!(?:@sb/theme-sdk|@sb/theme-sdk/client|react|react-dom)$)(?!\\.{1,2}/)',
      message: THEME_IMPORTS,
    },
  ],
};

/** The same for the platform's own themes that share the base theme's sections (P5-WP8). */
export const DERIVED_THEME_IMPORT_RESTRICTIONS = {
  patterns: [
    {
      regex:
        '^(?!(?:@sb/theme-sdk|@sb/theme-sdk/client|@sb/theme-base/kit|@sb/theme-base/kit/client|react|react-dom)$)(?!\\.{1,2}/)',
      message: THEME_IMPORTS,
    },
  ],
};

/** The syntax every package forbids (engineering standards §3). */
const KERNEL_RESTRICTED_SYNTAX = [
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
];

// A field or variable that holds minor units: `amount`, or a name ending in `Amount` such as
// `totalAmount` (the contracts' and the data model's naming).
const AMOUNT_NAME = '/^(amount|[a-z][A-Za-z0-9]*Amount)$/';
const AMOUNT = `:matches(MemberExpression[property.name=${AMOUNT_NAME}], Identifier[name=${AMOUNT_NAME}])`;

/**
 * Arithmetic on amounts outside `@sb/pricing` (P4.1.5; engineering standards §3): an amount as an
 * operand of `+ - * / % **`, of a compound assignment, of `++`, `--` or unary minus, or of a
 * `Math` function. Comparisons, copies and formatting stay allowed.
 */
export const AMOUNT_ARITHMETIC_RESTRICTIONS = [
  { selector: `BinaryExpression[operator=/^([-+*%]|\\*\\*)$/] > ${AMOUNT}`, message: MONEY },
  { selector: `BinaryExpression[operator='/'] > ${AMOUNT}`, message: MONEY },
  { selector: `AssignmentExpression[operator=/^([-+*%]|\\*\\*)=$/] > ${AMOUNT}`, message: MONEY },
  { selector: `AssignmentExpression[operator='/='] > ${AMOUNT}`, message: MONEY },
  { selector: `UpdateExpression > ${AMOUNT}`, message: MONEY },
  { selector: `UnaryExpression[operator='-'] > ${AMOUNT}`, message: MONEY },
  { selector: `CallExpression[callee.object.name='Math'] > ${AMOUNT}`, message: MONEY },
];

const BASE_RESTRICTED_SYNTAX = [...KERNEL_RESTRICTED_SYNTAX, ...AMOUNT_ARITHMETIC_RESTRICTIONS];

// Physical Tailwind utilities: margins, paddings, insets and scroll offsets on the left or right,
// one-sided borders and corners, and left or right alignment, floats and clears.
const PHYSICAL_UTILITY =
  '/(^|[\\s:!])(-?(m[lr]|p[lr]|left|right|scroll-[mp][lr])-|(border|rounded)-([lr]|[tb][lr])(-|\\s|$)|(text|float|clear)-(left|right)(\\s|$))/';

/** What user-interface code must not contain: literal text and physical layout. */
const UI_RESTRICTED_SYNTAX = [
  { selector: 'JSXText[value=/[A-Za-z]/]', message: TEXT },
  {
    selector:
      'JSXAttribute[name.name=/^(alt|aria-description|aria-label|aria-placeholder|aria-roledescription|aria-valuetext|label|placeholder|title)$/] > Literal[value=/[A-Za-z]/]',
    message: TEXT,
  },
  { selector: `Literal[value=${PHYSICAL_UTILITY}]`, message: LOGICAL },
  { selector: `TemplateElement[value.raw=${PHYSICAL_UTILITY}]`, message: LOGICAL },
  {
    selector:
      "JSXAttribute[name.name='style'] Property[key.name=/^((margin|padding|border)(Left|Right)|left|right)$/]",
    message: LOGICAL,
  },
];

/**
 * The ESLint flat configuration of one workspace package: the recommended JavaScript rules,
 * typescript-eslint's strict and stylistic type-checked presets, and the rules of
 * engineering standards §3.
 *
 * @param {{ tsconfigRootDir: string, computesAmounts?: boolean }} options `tsconfigRootDir` is
 *   the directory of the calling eslint.config.js, normally `import.meta.dirname`.
 *   `computesAmounts` lifts the amount arithmetic rule: only `@sb/pricing` sets it.
 */
export function createConfig({ tsconfigRootDir, computesAmounts = false }) {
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
          ...(computesAmounts ? KERNEL_RESTRICTED_SYNTAX : BASE_RESTRICTED_SYNTAX),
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
      files: ['**/*.test.{ts,tsx}'],
      rules: {
        '@typescript-eslint/no-non-null-assertion': 'off',
      },
    },
  );
}

/**
 * The configuration of a package with React code: everything of `createConfig`, ESLint React's
 * type-checked recommended rules (including its React Compiler and hooks rules) as errors, and
 * the user-interface rules of engineering standards §7.3: no literal text in JSX or in its
 * user-facing attributes, and no physical (left or right) layout utilities. Tests may use
 * literal text.
 *
 * @param {{ tsconfigRootDir: string }} options See `createConfig`.
 */
export function createReactConfig({ tsconfigRootDir }) {
  return defineConfig(
    createConfig({ tsconfigRootDir }),
    {
      files: ['**/*.{ts,tsx}'],
      extends: [eslintReact.configs['recommended-type-checked']],
      rules: {
        // The preset warns for these; a warning does not fail `pnpm lint`.
        '@eslint-react/dom-no-dangerously-set-innerhtml': 'error',
        '@eslint-react/exhaustive-deps': 'error',
        '@eslint-react/purity': 'error',
        '@eslint-react/set-state-in-effect': 'error',
        // React Compiler rules the preset leaves off.
        '@eslint-react/globals': 'error',
        '@eslint-react/immutability': 'error',
        '@eslint-react/refs': 'error',
        'no-restricted-syntax': ['error', ...BASE_RESTRICTED_SYNTAX, ...UI_RESTRICTED_SYNTAX],
      },
    },
    {
      files: ['**/*.test.{ts,tsx}', '**/*.config.{ts,mts}'],
      rules: {
        'no-restricted-syntax': ['error', ...BASE_RESTRICTED_SYNTAX],
      },
    },
  );
}

/**
 * The configuration of a theme package (`themes/*`): everything of `createReactConfig`, and only
 * the imports of `THEME_IMPORT_RESTRICTIONS` in its source. Its tests may import test tools.
 *
 * @param {{ tsconfigRootDir: string, sharesBase?: boolean }} options See `createConfig`;
 * `sharesBase` for a first-party theme built on `@sb/theme-base/kit`.
 */
export function createThemeConfig({ tsconfigRootDir, sharesBase = false }) {
  return defineConfig(createReactConfig({ tsconfigRootDir }), {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        sharesBase ? DERIVED_THEME_IMPORT_RESTRICTIONS : THEME_IMPORT_RESTRICTIONS,
      ],
    },
  });
}
