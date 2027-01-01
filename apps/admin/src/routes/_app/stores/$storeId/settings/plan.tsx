import { LoadingState, Skeleton } from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import { usageQuery } from '../../../../../api.ts';
import { Section } from '../../../../../catalog/section.tsx';
import { BillingSections } from '../../../../../plan/billing.tsx';
import { UsageMeters } from '../../../../../plan/usage.tsx';
import { LoadFailed, SettingsHeader } from '../../../../../settings/settings-page.tsx';
import { can } from '../../../../../shell/navigation.ts';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useCurrentStore } from '../route.tsx';

/**
 * Settings → Plan & billing (BIL-002 to BIL-006): what the store uses of its plan, and what it pays
 * for it. The bank sends the browser back here with `invoice` in the address.
 */
export const Route = createFileRoute('/_app/stores/$storeId/settings/plan')({
  component: PlanPage,
  validateSearch: z.object({
    invoice: z.string().max(40).optional().catch(undefined),
    // Zarinpal's word for how its page was left.
    Status: z.string().max(10).optional().catch(undefined),
  }),
});

function PlanPage(): JSX.Element {
  const t = useTranslations('admin.plan');
  const tForm = useTranslations('admin.settings.form');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const { invoice, Status: leftWith } = Route.useSearch();
  const navigate = Route.useNavigate();
  const usage = useQuery(usageQuery(api, store.id));
  return (
    <RequirePermission store={store} permission="settings:read">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
        <SettingsHeader storeId={store.id} title={t('title')} description={t('description')} />
        {can(store, 'billing:manage') ? (
          <BillingSections
            api={api}
            store={store}
            paidInvoice={invoice}
            gaveUp={leftWith === 'NOK'}
            onReturnSeen={() => void navigate({ search: {}, replace: true })}
          />
        ) : null}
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
