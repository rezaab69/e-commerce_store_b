import { Badge, type BadgeTone, Button, PageHeader, Skeleton } from '@sb/ui';
import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { ExternalLinkIcon } from 'lucide-react';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { KeyFigures } from '../../../../analytics/key-figures.tsx';
import { overviewQuery } from '../../../../analytics/queries.ts';
import { meQuery, type MeStore, storeQuery } from '../../../../api.ts';
import { storefrontUrl } from '../../../../env.ts';
import { RecentOrders } from '../../../../home/recent-orders.tsx';
import { SetupGuide } from '../../../../home/setup-guide.tsx';
import { addDays } from '../../../../lists/date-range-search.ts';
import { can } from '../../../../shell/navigation.ts';
import { useStoreToday } from '../../../../stores/use-store-formatters.ts';
import { useCurrentStore } from './route.tsx';

/** Home (UX §3): the store at a glance, and the setup guide until it is launched (TEN-008). */
export const Route = createFileRoute('/_app/stores/$storeId/')({ component: HomePage });

const STATUS_TONES: Readonly<Record<MeStore['status'], BadgeTone>> = {
  trial: 'accent',
  active: 'success',
  past_due: 'warning',
  suspended: 'danger',
  closed: 'neutral',
};

const STATUS_KEYS = {
  trial: 'trial',
  active: 'active',
  past_due: 'pastDue',
  suspended: 'suspended',
  closed: 'closed',
} as const satisfies Readonly<Record<MeStore['status'], string>>;

function HomePage(): JSX.Element {
  const t = useTranslations('admin.home');
  const { api } = Route.useRouteContext();
  const store = useCurrentStore();
  const { data: me } = useSuspenseQuery(meQuery(api));
  const details = useQuery(storeQuery(api, store.id));
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('title')}
        description={t('welcome', { name: me.user.name })}
        actions={
          details.data === undefined ? undefined : (
            <Button asChild variant="secondary">
              <a href={storefrontUrl(details.data.primaryDomain)} target="_blank" rel="noreferrer">
                <ExternalLinkIcon aria-hidden />
                {t('viewStore')}
              </a>
            </Button>
          )
        }
      />
      {can(store, 'analytics:read') ? <LastDays /> : null}
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <SetupGuide api={api} store={store} />
          {can(store, 'orders:read') ? <RecentOrders api={api} store={store} /> : null}
        </div>
        <section
          aria-labelledby="home-store"
          aria-busy={details.isPending}
          className="flex flex-col gap-3 rounded-lg border border-border bg-surface-raised p-5 shadow-sm max-xl:row-start-1"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="home-store" className="min-w-0 text-base font-semibold break-words">
              {store.name}
            </h2>
            <Badge tone={STATUS_TONES[store.status]}>
              {t(`status.${STATUS_KEYS[store.status]}`)}
            </Badge>
          </div>
          {details.data === undefined ? (
            <Skeleton className="h-5 w-64 max-w-full" />
          ) : (
            <p className="flex flex-col gap-0.5">
              <span className="text-xs text-fg-muted">{t('address')}</span>
              <span className="font-medium break-all">
                <bdi dir="ltr">{details.data.primaryDomain}</bdi>
              </span>
            </p>
          )}
          {store.status === 'trial' ? (
            <p className="border-t border-border pt-3 text-fg-muted">{t('trialNote')}</p>
          ) : null}
        </section>
      </div>
    </div>
  );
}

/** The key figures of the last seven days (ANL-001); nothing while they cannot be read. */
function LastDays(): JSX.Element | null {
  const t = useTranslations('admin.home.figures');
  const { api } = Route.useRouteContext();
  const store = useCurrentStore();
  const today = useStoreToday() ?? '';
  const range = { from: today === '' ? '' : addDays(today, -6), to: today };
  const overview = useQuery({ ...overviewQuery(api, store.id, range), enabled: today !== '' });
  if (overview.isError) return null;
  return (
    <section aria-labelledby="home-figures" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="home-figures" className="text-base font-semibold">
          {t('title')}
        </h2>
        <Link
          to="/stores/$storeId/analytics"
          params={{ storeId: store.id }}
          className="font-medium text-accent hover:underline"
        >
          {t('more')}
        </Link>
      </div>
      <KeyFigures overview={overview.data} />
    </section>
  );
}
