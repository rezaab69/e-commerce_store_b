// The theme lint rule (P3.1.6; engineering standards §1): a theme imports only the SDK's main
// entry, React and its own files.
import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';

import {
  createThemeConfig,
  DERIVED_THEME_IMPORT_RESTRICTIONS,
  THEME_IMPORT_RESTRICTIONS,
} from '../eslint/index.js';

const linter = new Linter({ configType: 'flat' });
const configWith = (restrictions: typeof THEME_IMPORT_RESTRICTIONS) =>
  [
    {
      files: ['**/*.tsx'],
      languageOptions: { parser: tseslint.parser },
      rules: { 'no-restricted-imports': ['error', restrictions] },
    },
  ] satisfies Linter.Config[];

/** The import sources of `code` that the rule refuses. */
function refused(code: string, restrictions = THEME_IMPORT_RESTRICTIONS): string[] {
  return linter
    .verify(code, configWith(restrictions), 'themes/base/src/sections/hero.tsx')
    .map(({ message }) => message);
}

describe('the theme import rule', () => {
  it('allows the SDK, React and the theme’s own files', () => {
    expect(
      refused(
        [
          "import { defineSection, s } from '@sb/theme-sdk';",
          "import type { StorefrontProduct } from '@sb/theme-sdk';",
          "import { usePredictiveSearch } from '@sb/theme-sdk/client';",
          "import { useState } from 'react';",
          "import { useFormStatus } from 'react-dom';",
          "import { ProductCard } from '../components/product-card.tsx';",
          "export { hero } from './hero.tsx';",
        ].join('\n'),
      ),
    ).toEqual([]);
  });

  it('refuses everything else, type imports and re-exports included', () => {
    const sources = [
      '@sb/theme-sdk/runtime',
      '@sb/theme-sdk/document',
      '@sb/theme-sdk/client/use-predictive-search.ts',
      '@sb/core',
      'zod',
      'next/link',
      'node:fs',
      'react-dom/server',
    ];
    const code = sources.map((source, index) =>
      index % 2 === 0
        ? `import x${String(index)} from '${source}';`
        : `export type { X } from '${source}';`,
    );
    const messages = refused(code.join('\n'));
    expect(messages).toHaveLength(sources.length);
    expect(messages[0]).toContain('A theme imports only @sb/theme-sdk (and @sb/theme-sdk/client');
  });

  it('lets a theme built on the base theme import its kit, and nothing else of it', () => {
    const kit = "import { headerStyles } from '@sb/theme-base/kit';";
    expect(refused(kit)).toHaveLength(1);
    expect(refused(kit, DERIVED_THEME_IMPORT_RESTRICTIONS)).toEqual([]);
    const client = "import { useProduct } from '@sb/theme-base/kit/client';";
    expect(refused(client)).toHaveLength(1);
    expect(refused(client, DERIVED_THEME_IMPORT_RESTRICTIONS)).toEqual([]);
    for (const source of ['@sb/theme-base', '@sb/theme-base/testing', '@sb/core', 'next/link']) {
      expect(
        refused(`import x from '${source}';`, DERIVED_THEME_IMPORT_RESTRICTIONS),
        source,
      ).toHaveLength(1);
    }
  });
});

describe('createThemeConfig', () => {
  it('applies the rule to a theme’s source, not to its tests', () => {
    const entries = createThemeConfig({ tsconfigRootDir: import.meta.dirname });
    const themed = entries.filter((entry) => entry.rules?.['no-restricted-imports'] !== undefined);
    expect(themed).toEqual([
      {
        files: ['src/**/*.{ts,tsx}'],
        ignores: ['**/*.test.{ts,tsx}'],
        rules: { 'no-restricted-imports': ['error', THEME_IMPORT_RESTRICTIONS] },
      },
    ]);
    const shared = createThemeConfig({ tsconfigRootDir: import.meta.dirname, sharesBase: true });
    expect(shared.map(({ rules }) => rules?.['no-restricted-imports'])).toContainEqual([
      'error',
      DERIVED_THEME_IMPORT_RESTRICTIONS,
    ]);
  });
});
