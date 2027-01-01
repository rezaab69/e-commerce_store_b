// The newest orders on Home (UX §3): what came in since the last look, each one click from its page.
import { Badge, Button, EmptyState, Skeleton } from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { type AdminApi, type MeStore, ordersQuery, type OrderSummary } from '../api.ts';
import { messageKeyOf } from '../errors.ts';
import { FINANCIAL_TONES, FULFILLMENT_TONES, moneyText } from '../orders/order-text.ts';
import { useStoreFormatters } from '../stores/use-store-formatters.ts';
import { can } from '../shell/navigation.ts';
import { InboxIcon } from 'lucide-react';

const SHOWN = 5;

export function RecentOrders({
  api,
  store,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
}): JSX.Element {
  const t = useTranslations('admin.home.recent');
  const orders = useQuery(ordersQuery(api, store.id, { limit: SHOWN, status: 'open' }));
  return (
    <section
      aria-labelledby="home-orders"
      aria-busy={orders.isPending}
      className="flex flex-col overflow-hidden rounded-lg border border-border bg-surface-raised shadow-sm"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-4 md:px-6 pt-4 pb-3">
        <h2 id="home-orders" className="text-base font-semibold">
          {t('title')}
        </h2>
        <Link
          to="/stores/$storeId/orders"
          params={{ storeId: store.id }}
          className="font-medium text-accent hover:underline"
        >
          {t('all')}
        </Link>
      </div>
      {orders.isError ? (
        <p className="px-4 md:px-6 pb-4 text-fg-muted">{t('failed')}</p>
      ) : orders.data === undefined ? (
        <div
          role="status"
          aria-label={t('loading')}
          className="flex flex-col gap-2 px-4 md:px-6 pb-4"
        >
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : orders.data.data.length === 0 ? (
        <EmptyState
          variant="inset"
          className="border-t border-border"
          icon={<InboxIcon aria-hidden />}
          title={t('emptyTitle')}
          description={t('empty')}
          action={
            can(store, 'orders:write') ? (
              <Button asChild variant="secondary">
                <Link to="/stores/$storeId/orders/drafts/new" params={{ storeId: store.id }}>
                  {t('create')}
                </Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ul className="divide-y divide-border border-t border-border">
          {orders.data.data.map((order) => (
            <li key={order.id}>
              <RecentOrder order={order} storeId={store.id} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function RecentOrder({
  order,
  storeId,
}: {
  readonly order: OrderSummary;
  readonly storeId: string;
}): JSX.Element {
  const t = useTranslations('admin.orders');
  const formatters = useStoreFormatters();
  return (
    <Link
      to="/stores/$storeId/orders/$orderId"
      params={{ storeId, orderId: order.id }}
      className="flex min-h-14 flex-wrap items-center gap-x-4 gap-y-1.5 px-4 md:px-6 py-2.5 transition-colors duration-(--sb-duration-fast) hover:bg-canvas focus-visible:-outline-offset-2"
    >
      <span className="flex min-w-40 flex-1 flex-col">
        <span className="font-medium">
          <bdi>{order.name}</bdi>
          <span className="ms-2 font-normal">
            <bdi>{order.customerName === '' ? order.email : order.customerName}</bdi>
          </span>
        </span>
        <span className="text-xs text-fg-muted">
          {formatters.dateTime(new Date(order.placedAt))}
        </span>
      </span>
      <span className="flex flex-wrap gap-1.5">
        <Badge tone={FINANCIAL_TONES[order.financialStatus]}>
          {t(`financial.${messageKeyOf(order.financialStatus)}`)}
        </Badge>
        <Badge tone={FULFILLMENT_TONES[order.fulfillmentStatus]}>
          {t(`fulfillment.${messageKeyOf(order.fulfillmentStatus)}`)}
        </Badge>
      </span>
      <span className="min-w-20 text-end font-medium tabular-nums">
        {moneyText(formatters, order.total)}
      </span>
    </Link>
  );
}
