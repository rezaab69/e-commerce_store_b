'use client';

import { useParams } from 'next/navigation';
import type { JSX } from 'react';

import { translatorFor } from '../../i18n.ts';
import { DEFAULT_LOCALE, isLocale, localPath } from '../../locales.ts';

export default function NotFound(): JSX.Element {
  const given = useParams().locale;
  const locale = typeof given === 'string' && isLocale(given) ? given : DEFAULT_LOCALE;
  const t = translatorFor(locale);
  return (
    <div className="wrap page">
      <h1>{t('notFound.title')}</h1>
      <p className="lead">{t('notFound.text')}</p>
      <p>
        <a className="button" href={localPath(locale, '/')}>
          {t('notFound.home')}
        </a>
      </p>
    </div>
  );
}
