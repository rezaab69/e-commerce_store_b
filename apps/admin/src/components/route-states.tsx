// The states every route shares (engineering standards §7.1; P1.8.6): failed, loading, not found
// and no access. Each says what happened and what to do next (UX §5).
import { Button, LoadingState } from '@sb/ui';
import { type ErrorComponentProps, Link, useRouter } from '@tanstack/react-router';
import { LockIcon, SearchXIcon } from 'lucide-react';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { statusOf } from '../errors.ts';
import { ApiError } from '@sb/api-client';

/**
 * A route that failed. A store or record that does not exist, or that the user may not see,
 * gets the not-found page, as the API answers both with 404 (API design §5); a permission the
 * role lacks gets the no-access page.
 */
export function RouteError({ error, reset }: ErrorComponentProps): JSX.Element {
  const t = useTranslations('admin.errors');
  const router = useRouter();
  const status = statusOf(error);
  if (status === 404) return <NotFound />;
  if (status === 403) return <NoAccess />;
  const requestId = error instanceof ApiError ? error.requestId : null;
  return (
    <section role="alert" className="flex flex-col items-start gap-3 p-4 md:p-6">
      <h1 className="text-xl font-semibold tracking-tight md:text-2xl">{t('unexpectedTitle')}</h1>
      <p className="text-fg-muted">
        {error instanceof ApiError && error.kind === 'network'
          ? t('networkDescription')
          : t('unexpectedDescription')}
      </p>
      {requestId === null ? null : (
        <p className="text-sm text-fg-muted">{t('requestId', { requestId })}</p>
      )}
      <Button
        onClick={() => {
          reset();
          void router.invalidate();
        }}
      >
        {t('retry')}
      </Button>
    </section>
  );
}

export function PageSkeleton(): JSX.Element {
  const t = useTranslations('admin.states');
  return <LoadingState label={t('loading')} />;
}

export function NotFound(): JSX.Element {
  const t = useTranslations('admin.errors');
  return (
    <section className="flex flex-col items-start gap-3 p-4 md:p-6">
      <SearchXIcon aria-hidden className="size-8 text-fg-muted" />
      <h1 className="text-xl font-semibold tracking-tight md:text-2xl">{t('notFoundTitle')}</h1>
      <p className="text-fg-muted">{t('notFoundDescription')}</p>
      <Button asChild variant="secondary">
        <Link to="/">{t('goHome')}</Link>
      </Button>
    </section>
  );
}

/** A screen the user's role does not open (UX §5 "Permissions"): who can change that. */
export function NoAccess(): JSX.Element {
  const t = useTranslations('admin.errors');
  return (
    <section className="flex flex-col items-start gap-3">
      <LockIcon aria-hidden className="size-8 text-fg-muted" />
      <h1 className="text-xl font-semibold tracking-tight md:text-2xl">{t('noAccessTitle')}</h1>
      <p className="max-w-prose text-fg-muted">{t('noAccessDescription')}</p>
      <Button asChild variant="secondary">
        <Link to="/">{t('goHome')}</Link>
      </Button>
    </section>
  );
}
