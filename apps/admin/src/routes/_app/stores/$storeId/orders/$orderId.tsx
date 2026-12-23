import { LoadingState, Skeleton } from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { orderQuery } from '../../../../../api.ts';
import { RouteError } from '../../../../../components/route-states.tsx';
import { OrderPage } from '../../../../../orders/order-page.tsx';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useCurrentStore } from '../route.tsx';

/** An order (ORD-002, ORD-003, ORD-005; P4.8.5). */
export const Route = createFileRoute('/_app/stores/$storeId/orders/$orderId')({
  component: OrderRoute,
});

function OrderRoute(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="orders:read">
      <OrderLoader />
    </RequirePermission>
  );
}

function OrderLoader(): JSX.Element {
  const t = useTranslations('admin.orders.page');
  const store = useCurrentStore();
  const { api, ids } = Route.useRouteContext();
  const { orderId } = Route.useParams();
  const order = useQuery(orderQuery(api, store.id, orderId));
  if (order.isError) {
    return <RouteError error={order.error} reset={() => void order.refetch()} />;
  }
  if (order.isPending) {
    return (
      <LoadingState label={t('loading')}>
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </LoadingState>
    );
  }
  return <OrderPage key={order.data.id} api={api} ids={ids} store={store} order={order.data} />;
}
