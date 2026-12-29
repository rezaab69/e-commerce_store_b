// The timeline of an order (ORD-002, ORD-005): everything that happened to it, the newest first,
// with who did it, and the box in which staff leave notes for each other.
import { ORDER_COMMENT_MAX_LENGTH } from '@sb/contracts';
import { type JSX, useCallback } from 'react';
import { useFormatter, useTranslations } from 'use-intl';

import type { AdminApi, MeStore, OrderEvent } from '../api.ts';
import { Timeline } from '../components/timeline.tsx';
import { messageKeyOf } from '../errors.ts';
import { useStoreFormatters } from '../stores/use-store-formatters.ts';
import { moneyText } from './order-text.ts';

const PAGE_SIZE = 20;

export function OrderTimeline({
  api,
  store,
  orderId,
  version,
  editable,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly orderId: string;
  /** Of the order: a new one has something new to tell. */
  readonly version: number;
  readonly editable: boolean;
}): JSX.Element {
  const describe = useDescribeEvent();
  const params = { storeId: store.id, orderId };
  return (
    <Timeline<OrderEvent>
      texts="admin.orders.timeline"
      queryKey={['stores', store.id, 'orders', orderId, 'events', version]}
      load={(cursor, signal) =>
        api.listOrderEvents(
          { params, query: { limit: PAGE_SIZE, ...(cursor === null ? {} : { cursor }) } },
          { signal },
        )
      }
      describe={describe}
      comment={editable ? (message) => api.createOrderComment({ params, body: { message } }) : null}
      commentMaxLength={ORDER_COMMENT_MAX_LENGTH}
    />
  );
}

function useDescribeEvent(): (event: OrderEvent) => string {
  const t = useTranslations('admin.orders.timeline');
  const tPage = useTranslations('admin.orders.page');
  const tDisputes = useTranslations('admin.orders.disputes');
  const format = useFormatter();
  const formatters = useStoreFormatters();
  return useCallback(
    ({ type, data }: OrderEvent) => {
      switch (type) {
        case 'cancelled': {
          const reason =
            data.reason === undefined ? '' : tPage(`reasons.${messageKeyOf(data.reason)}`);
          return t(data.restocked === true ? 'cancelledRestocked' : 'cancelled', { reason });
        }
        case 'oversold':
          return t('oversold', { count: data.variantIds?.length ?? 0 });
        case 'tags_changed':
          return [
            ...(data.added?.length ? [t('tagsAdded', { tags: format.list(data.added) })] : []),
            ...(data.removed?.length
              ? [t('tagsRemoved', { tags: format.list(data.removed) })]
              : []),
          ].join(' ');
        case 'fulfilled':
          return t('fulfilled', { count: data.units ?? 0 });
        case 'refunded':
        case 'refund_failed': {
          const amount = data.amount === undefined ? '' : moneyText(formatters, data.amount);
          if (type === 'refund_failed') return t('refundFailed', { amount });
          return t(data.refundMethod === 'manual' ? 'refundedByHand' : 'refunded', { amount });
        }
        case 'dispute_opened':
        case 'dispute_changed': {
          const amount = data.amount === undefined ? '' : moneyText(formatters, data.amount);
          const status =
            data.disputeStatus === undefined
              ? ''
              : tDisputes(`statuses.${messageKeyOf(data.disputeStatus)}`);
          return t(messageKeyOf(type), { amount, status });
        }
        case 'tracking_changed':
          return t('trackingChanged');
        case 'placed':
        case 'paid':
        case 'archived':
        case 'unarchived':
        case 'comment':
        case 'authorized':
        case 'voided':
          return t(type);
        case 'capture_requested':
          return t('captureRequested');
        case 'capture_failed':
          return t('captureFailed');
        case 'void_requested':
          return t('voidRequested');
        case 'capture_due':
          return t('captureDue');
      }
    },
    [t, tPage, tDisputes, format, formatters],
  );
}
