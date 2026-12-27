import type { Metadata } from 'next';
import type { JSX } from 'react';

import { ThemePicture } from '../../../components/theme-picture.tsx';
import { metadataOf, pageOf, type PageProps, themesOnOffer } from '../../../request.ts';

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const page = await pageOf(params);
  return metadataOf(page, '/themes', {
    title: page.t('themes.metaTitle'),
    description: page.t('themes.metaDescription'),
  });
}

export default async function ThemesPage({ params }: PageProps): Promise<JSX.Element> {
  const { env, locale, t } = await pageOf(params);
  const offer = await themesOnOffer(locale);
  return (
    <div className="wrap page">
      <h1>{t('themes.title')}</h1>
      <p className="lead">{t('themes.lead')}</p>
      {offer === null || offer.data.length === 0 ? (
        <p className="card">{t('themes.away')}</p>
      ) : (
        <ul className="themes">
          {offer.data.map((theme, index) => (
            <li key={theme.slug}>
              <ThemePicture
                slug={theme.slug}
                locale={locale}
                alt={t('home.pictureAlt', { theme: theme.name })}
                first={index === 0}
              />
              <div>
                <h2>{theme.name}</h2>
                <p>{theme.description}</p>
                <p className="note">{t('themes.styles', { count: theme.styles.length })}</p>
                <p>
                  <a
                    className="button quiet"
                    href={new URL(`/demo/${theme.slug}/${locale}/default/index`, env.DEMO_URL).href}
                    aria-label={t('themes.demoOf', { name: theme.name })}
                  >
                    {t('themes.demo')}
                  </a>
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
