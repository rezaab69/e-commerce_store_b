import { readdir } from 'node:fs/promises';

import { HELP_ARTICLES, isHelpArticle } from '@sb/i18n/help';
import { describe, expect, it } from 'vitest';

import { LOCALES } from '../locales.ts';
import { CONTENTS, categoryOf, HELP_CATEGORIES } from './articles.ts';
import { library, searchLibrary } from './library.ts';
import type { Block } from './markdown.ts';

const linksOf = (blocks: readonly Block[]): string[] =>
  blocks
    .flatMap((block) => {
      if (block.kind === 'list') return block.items.flat();
      return block.kind === 'paragraph' ? block.content : [];
    })
    .flatMap((part) => (part.kind === 'link' ? [part.href] : []));

describe('the help center', () => {
  it('has every article in one place of its contents', () => {
    const listed = HELP_CATEGORIES.flatMap((category) => CONTENTS[category]);
    expect(listed.toSorted()).toEqual([...HELP_ARTICLES].sort());
    expect(categoryOf('refunds')).toBe('selling');
  });

  it.each(LOCALES)('has a file for each article in %s, and no other', async (locale) => {
    const files = await readdir(new URL(`../../content/help/${locale}/`, import.meta.url));
    expect(files.sort()).toEqual(HELP_ARTICLES.map((slug) => `${slug}.md`).sort());
  });

  it.each(LOCALES)('links only to articles that exist, in %s', async (locale) => {
    for (const [slug, { blocks }] of await library(locale)) {
      for (const href of linksOf(blocks))
        expect(isHelpArticle(href), `${slug} → ${href}`).toBe(true);
    }
  });

  it('says the same in each language: the same lists, and the same links', async () => {
    const [source, ...others] = await Promise.all(LOCALES.map(library));
    for (const translated of others) {
      for (const [slug, article] of source ?? []) {
        const other = translated.get(slug)?.blocks ?? [];
        const shape = (blocks: readonly Block[]) =>
          blocks.map((block) => (block.kind === 'list' ? block.items.length : block.kind));
        expect(shape(other), slug).toEqual(shape(article.blocks));
        expect(linksOf(other).sort(), slug).toEqual(linksOf(article.blocks).sort());
      }
    }
  });
});

describe('the search of the help center', () => {
  it('finds articles that have every word, the ones about it first', async () => {
    const articles = await library('en');
    expect(searchLibrary(articles, 'Refunds')[0]).toBe('refunds');
    expect(searchLibrary(articles, 'domain certificate')).toEqual(['domains']);
    expect(searchLibrary(articles, 'xylophone')).toEqual([]);
    expect(searchLibrary(articles, ' ,. ')).toEqual([]);
  });

  it('does not mind which keyboard a Persian word was typed on', async () => {
    const articles = await library('fa');
    expect(searchLibrary(articles, 'ماليات')[0]).toBe('taxes');
    expect(searchLibrary(articles, 'صفحه‌ها')).toContain('pages-and-blogs');
  });
});
