import { POLICY_TYPES, type PolicyType } from '@sb/contracts';
import { LoadingState, Skeleton } from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { policyQuery } from '../../../../../../api.ts';
import { NotFound, RouteError } from '../../../../../../components/route-states.tsx';
import { PolicyEditor } from '../../../../../../settings/policy-editor.tsx';
import { RequirePermission } from '../../../../../../shell/require-permission.tsx';
import { useCurrentStore } from '../../route.tsx';

/** One policy (CNT-005, P4.11.1). */
export const Route = createFileRoute('/_app/stores/$storeId/settings/policies/$policyType')({
  component: PolicyPage,
});

function PolicyPage(): JSX.Element {
  const store = useCurrentStore();
  const { policyType } = Route.useParams();
  const type = POLICY_TYPES.find((known) => known === policyType);
  if (type === undefined) return <NotFound />;
  return (
    <RequirePermission store={store} permission="content:read">
      <PolicyLoader policyType={type} />
    </RequirePermission>
  );
}

function PolicyLoader({ policyType }: { readonly policyType: PolicyType }): JSX.Element {
  const t = useTranslations('admin.settings.policies');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const policy = useQuery(policyQuery(api, store.id, policyType));
  if (policy.isError) {
    return <RouteError error={policy.error} reset={() => void policy.refetch()} />;
  }
  if (policy.isPending) {
    return (
      <LoadingState label={t('loadingPolicy')}>
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </LoadingState>
    );
  }
  return <PolicyEditor key={policyType} api={api} store={store} policy={policy.data} />;
}
