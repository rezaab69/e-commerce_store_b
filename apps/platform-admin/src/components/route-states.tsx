import { Button, LoadingState } from '@sb/ui';
import { type ErrorComponentProps, Link, useRouter } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { statusOf, useDescribeFailure } from '../errors.ts';

/** A page that failed; a role that may not open it reads so in the API's words. */
export function RouteError({ error, reset }: ErrorComponentProps): JSX.Element {
  const t = useTranslations('states');
  const router = useRouter();
  const describeFailure = useDescribeFailure();
  if (statusOf(error) === 404) return <NotFound />;
  return (
    <section role="alert" className="flex flex-col items-start gap-3 p-4 md:p-6">
      <h1 className="text-xl font-semibold tracking-tight md:text-2xl">{t('failedTitle')}</h1>
      <p className="text-fg-muted">{describeFailure(error)}</p>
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
  const t = useTranslations('states');
  return <LoadingState label={t('loading')} />;
}

export function NotFound(): JSX.Element {
  const t = useTranslations('states');
  return (
    <section className="flex flex-col items-start gap-3 p-4 md:p-6">
      <h1 className="text-xl font-semibold tracking-tight md:text-2xl">{t('notFoundTitle')}</h1>
      <Button asChild variant="secondary">
        <Link to="/">{t('goHome')}</Link>
      </Button>
    </section>
  );
}
