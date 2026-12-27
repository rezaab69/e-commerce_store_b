import type { JSX } from 'react';

import { localPath } from '../locales.ts';
import type { Page } from '../request.ts';

/** A plain form: the results are a page like any other. */
export function HelpSearch({
  page: { locale, t },
  query = '',
}: {
  readonly page: Page;
  readonly query?: string;
}): JSX.Element {
  return (
    <search>
      <form className="search" action={localPath(locale, '/help')}>
        <label htmlFor="q">{t('help.searchLabel')}</label>
        <span>
          <input id="q" name="q" type="search" defaultValue={query} maxLength={100} required />
          <button className="button" type="submit">
            {t('help.search')}
          </button>
        </span>
      </form>
    </search>
  );
}
