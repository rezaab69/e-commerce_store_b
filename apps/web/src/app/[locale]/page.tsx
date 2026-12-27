import type { Metadata } from 'next';
import type { JSX } from 'react';

import { ThemePicture } from '../../components/theme-picture.tsx';
import { localPath } from '../../locales.ts';
import { metadataOf, pageOf, type PageProps, plansOnOffer } from '../../request.ts';

const STEPS = ['look', 'fill', 'open'] as const;
const REASONS = ['money', 'direction', 'data', 'fast'] as const;

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const page = await pageOf(params);
  const name = page.t('site.name');
  const title = page.t('home.metaTitle', { name });
  return {
    ...metadataOf(page, '/', { title, description: page.t('home.metaDescription') }),
    title: { absolute: title },
  };
}

export default async function HomePage({ params }: PageProps): Promise<JSX.Element> {
  const { env, locale, t } = await pageOf(params);
  const offer = await plansOnOffer();
  const signUp = new URL('/sign-up', env.ADMIN_URL).href;
  return (
    <>
      <section className="hero wrap">
        <div>
          <h1>{t('home.title')}</h1>
          <p className="lead">{t('home.lead')}</p>
          <p className="actions">
            <a className="button large" href={signUp}>
              {t('site.signUp')}
            </a>
            <a className="button quiet large" href={localPath(locale, '/themes')}>
              {t('home.seeThemes')}
            </a>
          </p>
          {offer === null ? null : (
            <p className="note">{t('home.trial', { days: offer.trialDays })}</p>
          )}
        </div>
        <ThemePicture
          slug="base"
          locale={locale}
          alt={t('home.pictureAlt', { theme: 'Base' })}
          first
        />
      </section>
      <section className="band">
        <div className="wrap">
          <h2>{t('home.stepsTitle')}</h2>
          <ol className="cards three steps">
            {STEPS.map((step) => (
              <li key={step}>
                <h3>{t(`home.steps.${step}.title`)}</h3>
                <p>{t(`home.steps.${step}.text`)}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>
      <section className="wrap">
        <h2>{t('home.whyTitle')}</h2>
        <ul className="cards two">
          {REASONS.map((reason) => (
            <li key={reason}>
              <h3>{t(`home.why.${reason}.title`)}</h3>
              <p>{t(`home.why.${reason}.text`)}</p>
            </li>
          ))}
        </ul>
      </section>
      <section className="band end">
        <div className="wrap">
          <h2>{t('home.endTitle')}</h2>
          <p>{t('home.endText')}</p>
          <p>
            <a className="button large" href={signUp}>
              {t('site.signUp')}
            </a>
          </p>
        </div>
      </section>
    </>
  );
}
