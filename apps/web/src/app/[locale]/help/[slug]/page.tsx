import { isHelpArticle } from '@sb/i18n/help';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { JSX } from 'react';

import { ArticleText } from '../../../../components/article-text.tsx';
import { HelpContact } from '../../../../components/help-contact.tsx';
import { HelpSearch } from '../../../../components/help-search.tsx';
import { categoryOf, CONTENTS } from '../../../../help/articles.ts';
import { library } from '../../../../help/library.ts';
import { localPath } from '../../../../locales.ts';
import { metadataOf, pageOf, type PageProps } from '../../../../request.ts';

type ArticleProps = PageProps<{ readonly slug: string }>;

async function articleOf({ params }: ArticleProps) {
  const page = await pageOf(params);
  const { slug } = await params;
  if (!isHelpArticle(slug)) notFound();
  const articles = await library(page.locale);
  const article = articles.get(slug);
  if (article === undefined) notFound();
  return { article, articles, page, slug };
}

export async function generateMetadata(props: ArticleProps): Promise<Metadata> {
  const { article, page, slug } = await articleOf(props);
  return metadataOf(page, `/help/${slug}`, {
    title: article.title,
    description: article.summary,
  });
}

export default async function ArticlePage(props: ArticleProps): Promise<JSX.Element> {
  const { article, articles, page, slug } = await articleOf(props);
  const { locale, t } = page;
  const category = categoryOf(slug);
  return (
    <div className="wrap page article">
      <nav aria-label={t('help.path')}>
        <ol className="path">
          <li>
            <a href={localPath(locale, '/help')}>{t('help.metaTitle')}</a>
          </li>
          <li>{t(`help.categories.${category}`)}</li>
        </ol>
      </nav>
      <article>
        <h1>{article.title}</h1>
        <p className="lead">{article.summary}</p>
        <ArticleText blocks={article.blocks} locale={locale} />
      </article>
      <nav aria-labelledby="more">
        <h2 id="more">{t('help.inCategory')}</h2>
        <ul>
          {CONTENTS[category]
            .filter((other) => other !== slug)
            .map((other) => (
              <li key={other}>
                <a href={localPath(locale, `/help/${other}`)}>{articles.get(other)?.title}</a>
              </li>
            ))}
        </ul>
      </nav>
      <HelpSearch page={page} />
      <HelpContact page={page} />
    </div>
  );
}
