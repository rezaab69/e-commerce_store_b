// @ts-check

/**
 * Formatting for every file type Prettier handles. Markdown is excluded at the repository root
 * because markdownlint governs it.
 *
 * @type {import('prettier').Config}
 */
export const prettierConfig = {
  printWidth: 100,
  singleQuote: true,
  trailingComma: 'all',
};
