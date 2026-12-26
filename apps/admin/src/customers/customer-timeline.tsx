// The timeline of a customer (CUS-004): how they came, what they agreed to, their orders, and the
// notes of staff.
import { CUSTOMER_COMMENT_MAX_LENGTH } from '@sb/contracts';
import { Link } from '@tanstack/react-router';
import type { JSX, ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import type { AdminApi, CustomerEvent, MeStore } from '../api.ts';
import { Timeline } from '../components/timeline.tsx';
import { messageKeyOf } from '../errors.ts';
import { can } from '../shell/navigation.ts';

const PAGE_SIZE = 20;

export function CustomerTimeline({
  api,
  store,
  customerId,
  version,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly customerId: string;
  /** Of the customer: a new one has something new to tell. */
  readonly version: number;
}): JSX.Element {
  const t = useTranslations('admin.customers.timeline');
  const tSources = useTranslations('admin.customers.editor.sources');
  const params = { storeId: store.id, customerId };
  const describe = ({ type, data }: CustomerEvent): ReactNode => {
    switch (type) {
      case 'subscribed':
      case 'unsubscribed':
        return t(type, { source: tSources(messageKeyOf(data.source ?? 'admin')) });
      case 'order_placed':
      case 'order_cancelled':
      case 'order_refunded': {
        const text = t(messageKeyOf(type), { name: data.orderName ?? '' });
        return data.orderId === undefined || !can(store, 'orders:read') ? (
          text
        ) : (
          <Link
            to="/stores/$storeId/orders/$orderId"
            params={{ storeId: store.id, orderId: data.orderId }}
            className="hover:underline"
          >
            {text}
          </Link>
        );
      }
      case 'created':
      case 'registered':
      case 'account_disabled':
      case 'account_enabled':
      case 'comment':
        return t(messageKeyOf(type));
    }
  };
  return (
    <Timeline<CustomerEvent>
      texts="admin.customers.timeline"
      queryKey={['stores', store.id, 'customers', customerId, 'events', version]}
      load={(cursor, signal) =>
        api.listCustomerEvents(
          { params, query: { limit: PAGE_SIZE, ...(cursor === null ? {} : { cursor }) } },
          { signal },
        )
      }
      describe={describe}
      comment={
        can(store, 'customers:write')
          ? (message) => api.createCustomerComment({ params, body: { message } })
          : null
      }
      commentMaxLength={CUSTOMER_COMMENT_MAX_LENGTH}
    />
  );
}
