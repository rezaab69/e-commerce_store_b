import type { JSX, ReactNode } from 'react';

import { localPath } from '../locales.ts';
import type { Page } from '../request.ts';

/** Where a page for developers is, with the way back. */
export function DeveloperPath({
  page: { locale, t },
  children,
}: {
  readonly page: Page;
  readonly children: ReactNode;
}): JSX.Element {
  return (
    <nav aria-label={t('developers.path')}>
      <ol className="path">
        <li>
          <a href={localPath(locale, '/developers')}>{t('developers.metaTitle')}</a>
        </li>
        {children}
      </ol>
    </nav>
  );
}
