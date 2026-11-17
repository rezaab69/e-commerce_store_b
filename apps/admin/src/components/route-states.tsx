// The states every route shares (engineering standards §7.1): failed, loading and not found.
// Each says what happened and what to do next (UX §5).
import { Button, Skeleton } from '@sb/ui';
import { type ErrorComponentProps, Link, useRouter } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

export function RouteError({ reset }: ErrorComponentProps): JSX.Element {
  const t = useTranslations('admin.errors');
  const router = useRouter();
  return (
    <section role="alert" className="flex flex-col items-start gap-3 p-4 md:p-6">
      <h1 className="text-xl font-semibold">{t('unexpectedTitle')}</h1>
      <p className="text-fg-muted">{t('unexpectedDescription')}</p>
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
  return (
    <div aria-busy="true" className="flex flex-col gap-4">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-24 w-full max-w-md" />
    </div>
  );
}

export function NotFound(): JSX.Element {
  const t = useTranslations('admin.errors');
  return (
    <section className="flex flex-col items-start gap-3">
      <h1 className="text-xl font-semibold">{t('notFoundTitle')}</h1>
      <p className="text-fg-muted">{t('notFoundDescription')}</p>
      <Button asChild variant="secondary">
        <Link to="/">{t('goHome')}</Link>
      </Button>
    </section>
  );
}
