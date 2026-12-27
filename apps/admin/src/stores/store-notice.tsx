// What everybody who works in a store has to know about its state (TEN-006, BIL-005): that it waits
// to be paid for, that it is out of service, or that it was closed and until when it can return.
import { Banner, Button, useToast } from '@sb/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { type AdminApi, billingQuery, type MeStore } from '../api.ts';
import { useDescribeFailure } from '../errors.ts';
import { can } from '../shell/navigation.ts';
import { useStoreFormatters } from './use-store-formatters.ts';

interface OfStore {
  readonly api: AdminApi;
  readonly store: MeStore;
}

const LINK = 'text-sm font-semibold underline underline-offset-2';

export function StoreNotice({ api, store }: OfStore): JSX.Element | null {
  switch (store.status) {
    case 'trial':
    case 'active':
      return null;
    case 'past_due':
      return can(store, 'billing:manage') ? <PastDue api={api} store={store} /> : null;
    case 'suspended':
      return <Suspended store={store} />;
    case 'closed':
      return <Closed api={api} store={store} />;
  }
}

function PlanLink({ store }: Pick<OfStore, 'store'>): JSX.Element {
  const t = useTranslations('admin.storeNotice');
  return (
    <Link to="/stores/$storeId/settings/plan" params={{ storeId: store.id }} className={LINK}>
      {t('plan')}
    </Link>
  );
}

function PastDue({ api, store }: OfStore): JSX.Element {
  const t = useTranslations('admin.storeNotice.pastDue');
  const formatters = useStoreFormatters();
  const stopsAt = useQuery(billingQuery(api, store.id)).data?.subscription.stopsAt ?? null;
  return (
    <Banner
      tone="warning"
      title={t('title')}
      description={
        stopsAt === null
          ? t('soon')
          : t('until', { date: formatters.date(new Date(stopsAt), 'long') })
      }
      action={<PlanLink store={store} />}
    />
  );
}

function Suspended({ store }: Pick<OfStore, 'store'>): JSX.Element {
  const t = useTranslations('admin.storeNotice.suspended');
  const byBilling = store.suspendedBy === 'billing';
  return (
    <Banner
      tone="danger"
      title={t('title')}
      description={byBilling ? t('billing') : t('platform')}
      action={byBilling && can(store, 'billing:manage') ? <PlanLink store={store} /> : undefined}
    />
  );
}

function Closed({ api, store }: OfStore): JSX.Element {
  const t = useTranslations('admin.storeNotice.closed');
  const formatters = useStoreFormatters();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const queryClient = useQueryClient();
  const reopen = useMutation({
    mutationFn: () => api.reopenStore({ params: { storeId: store.id } }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      await queryClient.invalidateQueries();
      toast({ title: t('reopened') });
    },
    onError: (error) => {
      toast({ title: t('failed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  const date = store.deletesAt === null ? '' : formatters.date(new Date(store.deletesAt), 'long');
  return (
    <Banner
      tone="warning"
      title={t('title')}
      description={t('until', { date })}
      action={
        can(store, 'store:close') ? (
          <Button
            variant="secondary"
            size="sm"
            disabled={reopen.isPending}
            onClick={() => {
              reopen.mutate();
            }}
          >
            {t('reopen')}
          </Button>
        ) : undefined
      }
    />
  );
}
