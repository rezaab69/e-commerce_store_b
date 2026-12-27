// The articles as they are read from content/help/, once per language and process, and the search
// over them: every word has to be found, and one in the title counts most.
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { HELP_ARTICLES, type HelpArticle } from '@sb/i18n/help';

import type { Locale } from '../locales.ts';
import { type Article, parseArticle, plainText } from './markdown.ts';

export type Library = ReadonlyMap<HelpArticle, Article>;

const shelves = new Map<Locale, Promise<Library>>();

async function read(locale: Locale): Promise<Library> {
  // The server is started in the site's own folder, also from its image.
  const folder = path.join(process.cwd(), 'content', 'help', locale);
  return new Map(
    await Promise.all(
      HELP_ARTICLES.map(
        async (slug) =>
          [slug, parseArticle(await readFile(path.join(folder, `${slug}.md`), 'utf8'))] as const,
      ),
    ),
  );
}

export function library(locale: Locale): Promise<Library> {
  const known = shelves.get(locale);
  if (known !== undefined) return known;
  const reading = read(locale);
  shelves.set(locale, reading);
  return reading;
}

/** Letters that Persian and Arabic keyboards write differently, case and marks do not matter. */
const normalized = (text: string): string =>
  text
    .normalize('NFKD')
    .replaceAll(/\p{M}/gu, '')
    .replaceAll('ي', 'ی')
    .replaceAll('ك', 'ک')
    .replaceAll('\u200C', ' ')
    .toLowerCase();

const RESULTS_MAX = 20;

export function searchLibrary(articles: Library, query: string): readonly HelpArticle[] {
  const words = normalized(query)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, 8);
  if (words.length === 0) return [];
  const found: { readonly slug: HelpArticle; readonly score: number }[] = [];
  for (const [slug, article] of articles) {
    const title = normalized(article.title);
    const summary = normalized(article.summary);
    const text = normalized(plainText(article));
    if (!words.every((word) => text.includes(word))) continue;
    const score = words.reduce(
      (sum, word) => sum + (title.includes(word) ? 4 : 0) + (summary.includes(word) ? 2 : 0),
      0,
    );
    found.push({ slug, score });
  }
  return found
    .sort((a, b) => b.score - a.score)
    .slice(0, RESULTS_MAX)
    .map(({ slug }) => slug);
}
