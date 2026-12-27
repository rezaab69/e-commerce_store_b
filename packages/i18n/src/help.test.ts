import { describe, expect, it } from 'vitest';

import { HELP_ARTICLES, isHelpArticle } from './help.ts';

describe('the articles of the help center', () => {
  it('have an address each', () => {
    expect(new Set(HELP_ARTICLES).size).toBe(HELP_ARTICLES.length);
    for (const slug of HELP_ARTICLES) expect(slug).toMatch(/^[a-z]+(-[a-z]+)*$/);
  });

  it('are known by it, and nothing else is one', () => {
    expect(isHelpArticle('orders')).toBe(true);
    expect(isHelpArticle('order')).toBe(false);
    expect(isHelpArticle('')).toBe(false);
  });
});
