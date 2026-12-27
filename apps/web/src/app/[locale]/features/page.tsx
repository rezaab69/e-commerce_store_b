import type { HelpArticle } from '@sb/i18n/help';
import type { Metadata } from 'next';
import type { JSX } from 'react';

import { library } from '../../../help/library.ts';
import { localPath } from '../../../locales.ts';
import { metadataOf, pageOf, type PageProps } from '../../../request.ts';

/** The features by what they are for, each group with an article that says how it works. */
const GROUPS = {
  design: { items: ['editor', 'themes', 'content', 'domain', 'search'], article: 'editor' },
  sell: { items: ['checkout', 'payments', 'shipping', 'discounts', 'drafts'], article: 'payments' },
  run: { items: ['orders', 'stock', 'invoices', 'bulk', 'staff'], article: 'orders' },
  grow: {
    items: ['analytics', 'segments', 'recovery', 'reviews', 'channels'],
    article: 'analytics',
  },
} as const satisfies Record<string, { items: readonly string[]; article: HelpArticle }>;

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const page = await pageOf(params);
  return metadataOf(page, '/features', {
    title: page.t('features.metaTitle'),
    description: page.t('features.metaDescription'),
  });
}

export default async function FeaturesPage({ params }: PageProps): Promise<JSX.Element> {
  const { locale, t } = await pageOf(params);
  const articles = await library(locale);
  return (
    <div className="wrap page">
      <h1>{t('features.title')}</h1>
      <p className="lead">{t('features.lead')}</p>
      <div className="cards two">
        {(Object.keys(GROUPS) as (keyof typeof GROUPS)[]).map((group) => {
          const { article, items } = GROUPS[group];
          return (
            <section key={group}>
              <h2>{t(`features.groups.${group}.title`)}</h2>
              <ul className="ticks">
                {items.map((item) => (
                  <li key={item}>
                    {t(`features.groups.${group}.items.${item}` as Parameters<typeof t>[0])}
                  </li>
                ))}
              </ul>
              <p>
                <a href={localPath(locale, `/help/${article}`)}>
                  {t('features.more', { title: articles.get(article)?.title ?? '' })}
                </a>
              </p>
            </section>
          );
        })}
      </div>
    </div>
  );
}
