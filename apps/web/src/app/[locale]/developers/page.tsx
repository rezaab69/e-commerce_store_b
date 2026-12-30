import type { Metadata } from 'next';
import type { JSX } from 'react';

import { GUIDES, guides } from '../../../developers/guides.ts';
import { API_NAMES, referenceOf } from '../../../developers/reference.ts';
import { adminOriginOf, apiAddressOf } from '../../../env.ts';
import { localPath } from '../../../locales.ts';
import { metadataOf, pageOf, type PageProps } from '../../../request.ts';

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const page = await pageOf(params);
  return metadataOf(page, '/developers', {
    title: page.t('developers.metaTitle'),
    description: page.t('developers.metaDescription', { name: page.t('site.name') }),
  });
}

export default async function DevelopersPage({ params }: PageProps): Promise<JSX.Element> {
  const { env, locale, t } = await pageOf(params);
  const articles = await guides(apiAddressOf(env), adminOriginOf(env));
  return (
    <div className="wrap page">
      <h1>{t('developers.title')}</h1>
      <p className="lead">{t('developers.lead')}</p>
      <section aria-labelledby="reference">
        <h2 id="reference">{t('developers.reference')}</h2>
        <ul className="cards two">
          {API_NAMES.map((name) => (
            <li key={name}>
              <h3>
                <a href={localPath(locale, `/developers/reference/${name}`)}>
                  {t(`developers.apis.${name}`)}
                </a>
              </h3>
              <p>{t(`developers.apiLeads.${name}`)}</p>
              <p className="note">
                {t('developers.operations', { count: referenceOf(name).operations.size })}
              </p>
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="guides">
        <h2 id="guides">{t('developers.guides')}</h2>
        {locale === 'en' ? null : <p className="note">{t('developers.language')}</p>}
        <ul className="results" lang="en" dir="ltr">
          {GUIDES.map((slug) => (
            <li key={slug}>
              <a href={localPath(locale, `/developers/${slug}`)}>{articles.get(slug)?.title}</a>
              <p>{articles.get(slug)?.summary}</p>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
