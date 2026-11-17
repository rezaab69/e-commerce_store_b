import { Button, Skeleton } from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { type JSX, useId } from 'react';
import { useTranslations } from 'use-intl';

import { versionQuery } from '../api.ts';

export const Route = createFileRoute('/')({ component: HomePage });

/** Home: a placeholder that proves the path from the admin to the API (P0-WP5). */
function HomePage(): JSX.Element {
  const t = useTranslations('admin.home');
  const headingId = useId();
  const { api } = Route.useRouteContext();
  const version = useQuery(versionQuery(api));

  let status: JSX.Element;
  if (version.isPending) {
    status = <Skeleton className="mt-2 h-7 w-40" />;
  } else if (version.isError) {
    status = (
      <div role="alert" className="mt-2 flex flex-col items-start gap-3">
        <p className="text-sm">{t('apiUnavailable')}</p>
        <Button
          variant="secondary"
          disabled={version.isFetching}
          onClick={() => {
            void version.refetch();
          }}
        >
          {t('retry')}
        </Button>
      </div>
    );
  } else {
    status = (
      <p className="mt-2 text-lg font-medium">
        {t('apiVersion', { version: version.data.version })}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      <section
        aria-labelledby={headingId}
        aria-busy={version.isPending}
        className="max-w-md rounded-lg border border-border bg-surface-raised p-4"
      >
        <h2 id={headingId} className="text-sm font-medium text-fg-muted">
          {t('apiHeading')}
        </h2>
        {status}
      </section>
    </div>
  );
}
