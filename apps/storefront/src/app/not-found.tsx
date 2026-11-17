import type { Metadata } from 'next';
import type { JSX } from 'react';

import { platformMessages as t } from '../i18n.ts';

export const metadata: Metadata = { title: t('storefront.storeNotFound.title') };

/**
 * The platform 404 (storefront §6): the answer to every request whose host is no store. It reads
 * no cookie or header (engineering standards §7.2), so it can be cached like any public page.
 */
export default function NotFound(): JSX.Element {
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-3 p-6">
      <h1 className="text-2xl font-semibold">{t('storefront.storeNotFound.title')}</h1>
      <p className="text-fg-muted">{t('storefront.storeNotFound.description')}</p>
    </main>
  );
}
