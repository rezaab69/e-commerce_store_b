import type { HelpArticle } from '@sb/i18n/help';
import type { Metadata } from 'next';
import type { JSX } from 'react';

import { HelpContact } from '../../../components/help-contact.tsx';
import { HelpSearch } from '../../../components/help-search.tsx';
import { CONTENTS, HELP_CATEGORIES } from '../../../help/articles.ts';
import { type Library, library, searchLibrary } from '../../../help/library.ts';
import { type Locale, localPath } from '../../../locales.ts';
import { metadataOf, pageOf, type PageProps } from '../../../request.ts';

const QUERY_MAX = 100;

async function queryOf(searchParams: PageProps['searchParams']): Promise<string> {
  const { q } = await searchParams;
  return typeof q === 'string' ? q.trim().slice(0, QUERY_MAX) : '';
}

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const page = await pageOf(params);
  const query = await queryOf(searchParams);
  return {
    ...metadataOf(page, '/help', {
      title: page.t('help.metaTitle'),
      description: page.t('help.metaDescription'),
    }),
    ...(query === '' ? {} : { robots: { index: false, follow: true } }),
  };
}

export default async function HelpPage({ params, searchParams }: PageProps): Promise<JSX.Element> {
  const page = await pageOf(params);
  const { locale, t } = page;
  const query = await queryOf(searchParams);
  const articles = await library(locale);
  const found = query === '' ? null : searchLibrary(articles, query);
  return (
    <div className="wrap page">
      <h1>{t('help.title')}</h1>
      <HelpSearch page={page} query={query} />
      {found === null ? (
        <div className="cards two">
          {HELP_CATEGORIES.map((category) => (
            <section key={category}>
              <h2>{t(`help.categories.${category}`)}</h2>
              <Titles slugs={CONTENTS[category]} articles={articles} locale={locale} />
            </section>
          ))}
        </div>
      ) : (
        <section>
          <h2 role="status">{t('help.results', { count: found.length, query })}</h2>
          {found.length === 0 ? (
            <p>{t('help.noResults')}</p>
          ) : (
            <ul className="results">
              {found.map((slug) => (
                <li key={slug}>
                  <a href={localPath(locale, `/help/${slug}`)}>{articles.get(slug)?.title}</a>
                  <p>{articles.get(slug)?.summary}</p>
                </li>
              ))}
            </ul>
          )}
          <p>
            <a href={localPath(locale, '/help')}>{t('help.all')}</a>
          </p>
        </section>
      )}
      <HelpContact page={page} />
    </div>
  );
}

function Titles({
  slugs,
  articles,
  locale,
}: {
  readonly slugs: readonly HelpArticle[];
  readonly articles: Library;
  readonly locale: Locale;
}): JSX.Element {
  return (
    <ul>
      {slugs.map((slug) => (
        <li key={slug}>
          <a href={localPath(locale, `/help/${slug}`)}>{articles.get(slug)?.title}</a>
        </li>
      ))}
    </ul>
  );
}
