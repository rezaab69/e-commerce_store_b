// What every page has: the way to the content, the menu, the language and the foot of the page.
import { systemClock } from '@sb/core';
import { languageName } from '@sb/i18n';
import { legalTexts } from '@sb/i18n/legal';
import type { JSX, ReactNode } from 'react';

import { LOCALES, localPath } from '../locales.ts';
import { legalSlug } from '../paths.ts';
import type { Page } from '../request.ts';

const MENU = ['features', 'pricing', 'themes', 'help'] as const;

export function Frame({
  page: { env, locale, t },
  children,
}: {
  readonly page: Page;
  readonly children: ReactNode;
}): JSX.Element {
  const signUp = new URL('/sign-up', env.ADMIN_URL).href;
  const texts = legalTexts(locale);
  return (
    <>
      <a className="skip" href="#main">
        {t('site.skip')}
      </a>
      <header className="top">
        <div className="wrap top-row">
          <a className="brand" href={localPath(locale, '/')}>
            {t('site.name')}
          </a>
          <nav aria-label={t('site.navigation')}>
            <ul>
              {MENU.map((entry) => (
                <li key={entry}>
                  <a href={localPath(locale, `/${entry}`)}>{t(`site.menu.${entry}`)}</a>
                </li>
              ))}
            </ul>
          </nav>
          <div className="top-actions">
            <a href={new URL('/sign-in', env.ADMIN_URL).href}>{t('site.signIn')}</a>
            <a className="button" href={signUp}>
              {t('site.signUp')}
            </a>
          </div>
        </div>
      </header>
      <main id="main" tabIndex={-1}>
        {children}
      </main>
      <footer className="foot">
        <div className="wrap foot-row">
          <nav aria-label={t('site.footer')}>
            <ul>
              <li>
                <a href={localPath(locale, '/developers')}>{t('site.developers')}</a>
              </li>
              {Object.entries(texts).map(([document, { title }]) => (
                <li key={document}>
                  <a href={localPath(locale, `/legal/${legalSlug(document)}`)}>{title}</a>
                </li>
              ))}
              <li>
                <a href={new URL('/report-abuse', env.ADMIN_URL).href}>{t('site.report')}</a>
              </li>
              {env.SUPPORT_EMAIL === undefined ? null : (
                <li>
                  <a href={`mailto:${env.SUPPORT_EMAIL}`}>{t('site.support')}</a>
                </li>
              )}
              {env.STATUS_URL === undefined ? null : (
                <li>
                  <a href={env.STATUS_URL}>{t('site.status')}</a>
                </li>
              )}
            </ul>
          </nav>
          <nav aria-label={t('site.language')}>
            <ul>
              {LOCALES.map((each) => (
                <li key={each}>
                  <a
                    href={localPath(each, '/')}
                    hrefLang={each}
                    lang={each}
                    aria-current={each === locale ? 'true' : undefined}
                  >
                    {languageName(each, each)}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <p>
            {t('site.rights', {
              year: String(systemClock.now().getUTCFullYear()),
              name: t('site.name'),
            })}
          </p>
        </div>
      </footer>
    </>
  );
}
