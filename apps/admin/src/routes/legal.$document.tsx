import { LEGAL_DOCUMENTS, LEGAL_VERSIONS } from '@sb/contracts';
import { legalTextsAreDrafts, legalTexts } from '@sb/i18n/legal';
import { Banner } from '@sb/ui';
import { createFileRoute, Link, notFound } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useFormatter, useLocale, useTranslations } from 'use-intl';

import { AuthFrame } from '../components/auth-layout.tsx';
import { messageKeyOf } from '../errors.ts';
import { versionDate } from '../legal/agreements-page.tsx';
import { slugOf } from '../legal/legal-link.tsx';

/** One of the platform's legal documents (DAT-003), for everybody, signed in or not. */
export const Route = createFileRoute('/legal/$document')({
  loader: ({ params }) => {
    const document = LEGAL_DOCUMENTS.find((name) => slugOf(name) === params.document);
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- the router's not-found
    if (document === undefined) throw notFound();
    return document;
  },
  component: LegalPage,
});

function LegalPage(): JSX.Element {
  const t = useTranslations('admin.legal');
  const format = useFormatter();
  const document = Route.useLoaderData();
  const text = legalTexts(useLocale())[document];
  return (
    <AuthFrame>
      <div className="flex w-full max-w-2xl flex-col gap-8">
        <article className="flex flex-col gap-6">
          <header className="flex flex-col gap-2">
            <h1 className="text-xl font-semibold tracking-tight md:text-2xl">{text.title}</h1>
            <p className="text-sm text-fg-muted">
              {t('version', { date: versionDate(format, LEGAL_VERSIONS[document]) })}
            </p>
            {legalTextsAreDrafts() ? <Banner tone="warning" title={t('draft')} /> : null}
            <p>{text.intro}</p>
          </header>
          {text.sections.map(({ heading, paragraphs }) => (
            <section key={heading} className="flex flex-col gap-2">
              <h2 className="text-base font-semibold">{heading}</h2>
              {paragraphs.map((paragraph) => (
                <p key={paragraph}>{paragraph}</p>
              ))}
            </section>
          ))}
        </article>
        <nav aria-label={t('all')} className="border-t border-border pt-4">
          <ul className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
            {LEGAL_DOCUMENTS.map((name) => (
              <li key={name}>
                <Link
                  to="/legal/$document"
                  params={{ document: slugOf(name) }}
                  className="text-link-inline"
                  activeProps={{ 'aria-current': 'page' }}
                >
                  {t(`documents.${messageKeyOf(name)}`)}
                </Link>
              </li>
            ))}
            <li>
              <Link to="/report-abuse" className="text-link-inline">
                {t('report')}
              </Link>
            </li>
          </ul>
        </nav>
      </div>
    </AuthFrame>
  );
}
