import { LoadingState, Skeleton } from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { customerQuery } from '../../../../../api.ts';
import { RouteError } from '../../../../../components/route-states.tsx';
import { CustomerEditor } from '../../../../../customers/customer-editor.tsx';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useCurrentStore } from '../route.tsx';

/** A customer (CUS-001 to CUS-003; P4.3.6). */
export const Route = createFileRoute('/_app/stores/$storeId/customers/$customerId')({
  component: CustomerPage,
});

function CustomerPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="customers:read">
      <CustomerLoader />
    </RequirePermission>
  );
}

function CustomerLoader(): JSX.Element {
  const t = useTranslations('admin.customers.editor');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const { customerId } = Route.useParams();
  const customer = useQuery(customerQuery(api, store.id, customerId));
  if (customer.isError) {
    return <RouteError error={customer.error} reset={() => void customer.refetch()} />;
  }
  if (customer.isPending) {
    return (
      <LoadingState label={t('loading')}>
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </LoadingState>
    );
  }
  return <CustomerEditor key={customer.data.id} api={api} store={store} customer={customer.data} />;
}
