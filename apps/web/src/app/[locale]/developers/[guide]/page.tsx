import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { JSX } from 'react';

import { ArticleText } from '../../../../components/article-text.tsx';
import { DeveloperPath } from '../../../../components/developer-path.tsx';
import { GUIDES, guides, isGuide } from '../../../../developers/guides.ts';
import { adminOriginOf, apiAddressOf } from '../../../../env.ts';
import { localPath } from '../../../../locales.ts';
import { metadataOf, pageOf, type PageProps } from '../../../../request.ts';

type GuideProps = PageProps<{ readonly guide: string }>;

async function guideOf({ params }: GuideProps) {
  const page = await pageOf(params);
  const { guide: slug } = await params;
  if (!isGuide(slug)) notFound();
  const articles = await guides(apiAddressOf(page.env), adminOriginOf(page.env));
  const article = articles.get(slug);
  if (article === undefined) notFound();
  return { article, articles, page, slug };
}

export async function generateMetadata(props: GuideProps): Promise<Metadata> {
  const { article, page, slug } = await guideOf(props);
  return metadataOf(page, `/developers/${slug}`, {
    title: article.title,
    description: article.summary,
  });
}

export default async function GuidePage(props: GuideProps): Promise<JSX.Element> {
  const { article, articles, page, slug } = await guideOf(props);
  const { locale, t } = page;
  return (
    <div className="wrap page article">
      <DeveloperPath page={page}>
        <li>{t('developers.guides')}</li>
      </DeveloperPath>
      {locale === 'en' ? null : <p className="note">{t('developers.language')}</p>}
      <article lang="en" dir="ltr">
        <h1>{article.title}</h1>
        <p className="lead">{article.summary}</p>
        <ArticleText blocks={article.blocks} locale={locale} under="/developers" />
      </article>
      <nav aria-labelledby="more">
        <h2 id="more">{t('developers.more')}</h2>
        <ul lang="en" dir="ltr">
          {GUIDES.filter((other) => other !== slug).map((other) => (
            <li key={other}>
              <a href={localPath(locale, `/developers/${other}`)}>{articles.get(other)?.title}</a>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
