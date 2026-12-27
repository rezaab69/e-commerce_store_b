import { LEGAL_DOCUMENTS } from '@sb/contracts';
import { legalTexts } from '@sb/i18n/legal';
import type { Metadata } from 'next';
import type { JSX } from 'react';

import { localPath } from '../../../locales.ts';
import { legalSlug } from '../../../paths.ts';
import { metadataOf, pageOf, type PageProps } from '../../../request.ts';

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const page = await pageOf(params);
  return metadataOf(page, '/legal', {
    title: page.t('legal.title'),
    description: page.t('legal.metaDescription', { name: page.t('site.name') }),
  });
}

export default async function LegalPage({ params }: PageProps): Promise<JSX.Element> {
  const { locale, t } = await pageOf(params);
  const texts = legalTexts(locale);
  return (
    <div className="wrap page">
      <h1>{t('legal.title')}</h1>
      <ul className="results">
        {LEGAL_DOCUMENTS.map((document) => (
          <li key={document}>
            <a href={localPath(locale, `/legal/${legalSlug(document)}`)}>{texts[document].title}</a>
            <p>{texts[document].intro}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
