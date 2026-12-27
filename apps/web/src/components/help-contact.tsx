import type { JSX } from 'react';

import type { Page } from '../request.ts';

/** The way to a person, once the articles did not help; nothing without an address for it. */
export function HelpContact({ page: { env, t } }: { readonly page: Page }): JSX.Element | null {
  if (env.SUPPORT_EMAIL === undefined) return null;
  return (
    <aside className="card" aria-labelledby="contact">
      <h2 id="contact">{t('help.contactTitle')}</h2>
      <p>{t('help.contactText')}</p>
      <p>
        <a className="button quiet" href={`mailto:${env.SUPPORT_EMAIL}`}>
          {t('site.support')}
        </a>
      </p>
    </aside>
  );
}
