// The setup guide on Home (TEN-008; P5.9.1, P5.9.4): what a store needs before it opens, each step
// checked by the platform itself, what makes it better, and the launch. Once the store is launched
// it only says so.
import { ApiError } from '@sb/api-client';
import type { LaunchCheck, SetupSuggestion } from '@sb/contracts';
import { Badge, Banner, Button, LoadingState, Skeleton, useToast } from '@sb/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { CheckCircle2Icon, CircleIcon } from 'lucide-react';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import {
  type AdminApi,
  type Answer,
  launchReadinessQuery,
  type MeStore,
  sampleDataQuery,
} from '../api.ts';
import { useDescribeFailure } from '../errors.ts';
import { ListFailed } from '../lists/list-failed.tsx';
import { can, type NavigationPath } from '../shell/navigation.ts';

type Readiness = Answer<'getLaunchReadiness'>;
type Step = LaunchCheck | SetupSuggestion;

/** Where each step is done, and the permission it takes. */
const STEPS: Readonly<
  Record<Step, { readonly to: NavigationPath; readonly permission: Parameters<typeof can>[1] }>
> = {
  products: { to: '/stores/$storeId/products', permission: 'products:write' },
  theme: { to: '/stores/$storeId/online-store/themes', permission: 'themes:write' },
  payments: { to: '/stores/$storeId/settings/payments', permission: 'payments:manage' },
  shipping: { to: '/stores/$storeId/settings/shipping', permission: 'settings:write' },
  policies: { to: '/stores/$storeId/settings/policies', permission: 'content:write' },
  domain: { to: '/stores/$storeId/online-store/domains', permission: 'domains:manage' },
};

/** In the order a merchant is likely to take them (UX §7, J1). */
const ORDER: readonly Step[] = ['products', 'theme', 'payments', 'shipping', 'policies', 'domain'];

function isDone({ checks, suggestions }: Readiness, step: Step): boolean {
  return (
    checks.some(({ check, passed }) => check === step && passed) ||
    suggestions.some(({ suggestion, done }) => suggestion === step && done)
  );
}

export function SetupGuide({
  api,
  store,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
}): JSX.Element {
  const t = useTranslations('admin.home.guide');
  const readiness = useQuery(launchReadinessQuery(api, store.id));
  if (readiness.isPending) {
    return (
      <LoadingState label={t('loading')}>
        <Skeleton className="h-64 w-full" />
      </LoadingState>
    );
  }
  if (readiness.isError) {
    return <ListFailed error={readiness.error} retry={() => void readiness.refetch()} />;
  }
  return (
    <>
      {readiness.data.launchedAt === null ? (
        <Guide api={api} store={store} readiness={readiness.data} />
      ) : null}
      {can(store, 'products:write') ? (
        <SampleData api={api} store={store} canAdd={!isDone(readiness.data, 'products')} />
      ) : null}
    </>
  );
}

function Guide({
  api,
  store,
  readiness,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly readiness: Readiness;
}): JSX.Element {
  const t = useTranslations('admin.home.guide');
  const done = ORDER.filter((step) => isDone(readiness, step)).length;
  const optional = new Set<Step>(readiness.suggestions.map(({ suggestion }) => suggestion));
  return (
    <section
      aria-labelledby="setup-guide"
      className="flex flex-col gap-4 rounded-lg border border-border bg-surface-raised p-4 shadow-sm md:p-6"
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="setup-guide" className="text-base font-semibold">
            {t('title')}
          </h2>
          <p id="setup-progress" className="text-fg-muted tabular-nums">
            {t('progress', { done, total: ORDER.length })}
          </p>
        </div>
        <progress
          value={done}
          max={ORDER.length}
          aria-labelledby="setup-progress"
          className="w-full"
        />
      </div>
      <ol className="flex flex-col divide-y divide-border">
        {ORDER.map((step) => {
          const { to, permission } = STEPS[step];
          const isPassed = isDone(readiness, step);
          return (
            <li key={step} className="flex flex-wrap items-center gap-3 py-3">
              {isPassed ? (
                <CheckCircle2Icon aria-hidden className="size-5 text-success" />
              ) : (
                <CircleIcon aria-hidden className="size-5 text-border-strong" />
              )}
              <div className="flex min-w-48 flex-1 flex-col gap-0.5">
                <p className="flex flex-wrap items-center gap-2 font-medium">
                  {t(`steps.${step}.title`)}
                  <span className="sr-only">{t(isPassed ? 'done' : 'open')}</span>
                  {optional.has(step) ? <Badge>{t('optional')}</Badge> : null}
                </p>
                <p className="text-sm text-fg-muted">{t(`steps.${step}.description`)}</p>
              </div>
              {can(store, permission) ? (
                <Button asChild size="sm" variant={isPassed ? 'ghost' : 'secondary'}>
                  <Link to={to} params={{ storeId: store.id }}>
                    {t(`steps.${step}.action`)}
                  </Link>
                </Button>
              ) : null}
            </li>
          );
        })}
      </ol>
      {can(store, 'store:manage') ? <Launch api={api} store={store} readiness={readiness} /> : null}
    </section>
  );
}

function Launch({
  api,
  store,
  readiness,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly readiness: Readiness;
}): JSX.Element {
  const t = useTranslations('admin.home.guide');
  const toast = useToast();
  const queryClient = useQueryClient();
  const describeFailure = useDescribeFailure();
  const launch = useMutation({
    mutationFn: () => api.launchStore({ params: { storeId: store.id } }),
    meta: { failures: 'local' },
    onSuccess: () => {
      toast({ title: t('launched', { store: store.name }), tone: 'success' });
    },
    onError: (error) => {
      const issues = error instanceof ApiError ? (error.problem?.errors ?? []) : [];
      const missing = issues.map(({ message }) => message).join(' ');
      toast({
        title: t('launchFailed'),
        description: missing === '' ? describeFailure(error) : missing,
        tone: 'danger',
      });
    },
    // A check may have changed meanwhile, whatever the outcome.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['stores', store.id] }),
  });
  if (store.isDevelopment) {
    return <Banner title={t('developmentTitle')} description={t('developmentDescription')} />;
  }
  const isReady = readiness.isReady && readiness.isEmailVerified;
  return (
    <div className="flex flex-col gap-3">
      {readiness.isEmailVerified ? null : (
        <Banner
          tone="warning"
          title={t('verifyEmailTitle')}
          description={t('verifyEmailDescription')}
        />
      )}
      <p id="launch-note" className="text-sm text-fg-muted">
        {t(isReady ? 'ready' : 'notReady')}
      </p>
      <Button
        className="self-start"
        disabled={!isReady || launch.isPending}
        aria-describedby="launch-note"
        onClick={() => {
          launch.mutate();
        }}
      >
        {t('launch')}
      </Button>
    </div>
  );
}

/** Sample products: offered while the store has none of its own, removed in one click (P5.9.2). */
function SampleData({
  api,
  store,
  canAdd,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly canAdd: boolean;
}): JSX.Element | null {
  const t = useTranslations('admin.home.samples');
  const toast = useToast();
  const queryClient = useQueryClient();
  const describeFailure = useDescribeFailure();
  const samples = useQuery(sampleDataQuery(api, store.id));
  const change = useMutation({
    mutationFn: async (action: 'add' | 'remove') => {
      const params = { storeId: store.id };
      if (action === 'add') await api.addSampleData({ params });
      else await api.removeSampleData({ params });
    },
    meta: { failures: 'local' },
    onSuccess: (_result, action) => {
      toast({ title: t(action === 'add' ? 'added' : 'removed'), tone: 'success' });
    },
    onError: (error) => {
      toast({ title: t('failed'), description: describeFailure(error), tone: 'danger' });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['stores', store.id] }),
  });
  if (samples.data === undefined) return null;
  const { products, collections } = samples.data;
  const has = products + collections > 0;
  if (has ? !can(store, 'products:delete') : !canAdd) return null;
  return (
    <section
      aria-labelledby="sample-data"
      className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface-raised p-4 shadow-sm md:p-6"
    >
      <div className="flex min-w-48 flex-1 flex-col gap-0.5">
        <h2 id="sample-data" className="text-base font-semibold">
          {t(has ? 'hasTitle' : 'title')}
        </h2>
        <p className="text-sm text-fg-muted">
          {has ? t('hasDescription', { products, collections }) : t('description')}
        </p>
      </div>
      <Button
        variant="secondary"
        disabled={change.isPending}
        onClick={() => {
          change.mutate(has ? 'remove' : 'add');
        }}
      >
        {t(has ? 'remove' : 'add')}
      </Button>
    </section>
  );
}
