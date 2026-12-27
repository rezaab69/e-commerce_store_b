'use client';

import { useParams } from 'next/navigation';
import type { JSX } from 'react';

import { translatorFor } from '../../i18n.ts';
import { DEFAULT_LOCALE, isLocale } from '../../locales.ts';

export default function Failed(): JSX.Element {
  const given = useParams().locale;
  const t = translatorFor(typeof given === 'string' && isLocale(given) ? given : DEFAULT_LOCALE);
  return (
    <div className="wrap page">
      <h1>{t('failed.title')}</h1>
      <p className="lead">{t('failed.text')}</p>
      <p>
        <a className="button" href="">
          {t('failed.retry')}
        </a>
      </p>
    </div>
  );
}
