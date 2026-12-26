import { LoadingState, Skeleton } from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { usageQuery } from '../../../../../api.ts';
import { Section } from '../../../../../catalog/section.tsx';
import { UsageMeters } from '../../../../../plan/usage.tsx';
import { LoadFailed, SettingsHeader } from '../../../../../settings/settings-page.tsx';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useCurrentStore } from '../route.tsx';

/** Settings → Plan (BIL-006; P7.1.3): what the store uses of its plan. */
export const Route = createFileRoute('/_app/stores/$storeId/settings/plan')({
  component: PlanPage,
});

function PlanPage(): JSX.Element {
  const t = useTranslations('admin.plan');
  const tForm = useTranslations('admin.settings.form');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const usage = useQuery(usageQuery(api, store.id));
  return (
    <RequirePermission store={store} permission="settings:read">
      <div className="flex max-w-3xl flex-col gap-6">
        <SettingsHeader storeId={store.id} title={t('title')} description={t('description')} />
        <Section title={t('usage.title')} description={t('usage.description')}>
          {usage.isPending ? (
            <LoadingState label={t('usage.loading')}>
              <Skeleton className="h-40 w-full" />
            </LoadingState>
          ) : usage.isError ? (
            <LoadFailed
              title={t('usage.loadFailed')}
              retryLabel={tForm('retry')}
              error={usage.error}
              retry={() => void usage.refetch()}
            />
          ) : (
            <UsageMeters meters={usage.data.meters} />
          )}
        </Section>
      </div>
    </RequirePermission>
  );
}
