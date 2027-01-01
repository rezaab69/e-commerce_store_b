import { Badge, LoadingState, Skeleton } from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { ChevronRightIcon } from 'lucide-react';
import type { JSX } from 'react';
import { useFormatter, useTranslations } from 'use-intl';

import { policiesQuery } from '../../../../../../api.ts';
import { LoadFailed, SettingsHeader } from '../../../../../../settings/settings-page.tsx';
import { RequirePermission } from '../../../../../../shell/require-permission.tsx';
import { useCurrentStore } from '../../route.tsx';

/** Settings → Policies (CNT-005, P4.11.1). */
export const Route = createFileRoute('/_app/stores/$storeId/settings/policies/')({
  component: PoliciesPage,
});

function PoliciesPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="content:read">
      <PoliciesScreen />
    </RequirePermission>
  );
}

function PoliciesScreen(): JSX.Element {
  const t = useTranslations('admin.settings.policies');
  const format = useFormatter();
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const policies = useQuery(policiesQuery(api, store.id));
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6">
      <SettingsHeader storeId={store.id} title={t('title')} description={t('description')} />
      {policies.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-64 w-full" />
        </LoadingState>
      ) : policies.isError ? (
        <LoadFailed
          title={t('loadFailed')}
          retryLabel={t('retry')}
          error={policies.error}
          retry={() => void policies.refetch()}
        />
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border bg-surface-raised shadow-sm">
          {policies.data.data.map(({ type, isWritten, updatedAt }) => (
            <li key={type}>
              <Link
                to="/stores/$storeId/settings/policies/$policyType"
                params={{ storeId: store.id, policyType: type }}
                className="flex items-center gap-3 p-4 hover:bg-surface-sunken"
              >
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="font-semibold">{t(`types.${type}`)}</span>
                  {updatedAt === null ? null : (
                    <span className="text-sm text-fg-muted">
                      {t('changed', {
                        when: format.dateTime(new Date(updatedAt), { dateStyle: 'medium' }),
                      })}
                    </span>
                  )}
                </span>
                <Badge tone={isWritten ? 'success' : 'neutral'}>
                  {t(isWritten ? 'written' : 'notWritten')}
                </Badge>
                <ChevronRightIcon
                  aria-hidden
                  className="size-5 shrink-0 text-fg-muted rtl:rotate-180"
                />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
