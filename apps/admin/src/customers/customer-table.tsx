// The table of customers, in the list of all of them and in that of the subscribers (CUS-001, MKT-003).
import { isCurrencyCode, money } from '@sb/core';
import { Badge, DataTable, dataTableColumns, RowTitle } from '@sb/ui';
import { Link, useNavigate } from '@tanstack/react-router';
import { type JSX, useMemo } from 'react';
import { useTranslations } from 'use-intl';

import type { CustomerSummary, MeStore } from '../api.ts';
import { messageKeyOf } from '../errors.ts';
import { useStoreFormatters } from '../stores/use-store-formatters.ts';
import { customerName } from './customer-form.ts';

const columns = dataTableColumns<CustomerSummary>();

const TONES = { guest: 'neutral', registered: 'success', disabled: 'danger' } as const;

export function CustomerTable({
  store,
  customers,
  subscribers,
}: {
  readonly store: MeStore;
  readonly customers: readonly CustomerSummary[];
  /** Whether it is the subscribers' list, which says since when and from where. */
  readonly subscribers: boolean;
}): JSX.Element {
  const t = useTranslations('admin.customers');
  const tSources = useTranslations('admin.customers.editor.sources');
  const formatters = useStoreFormatters();
  const navigate = useNavigate();
  const definitions = useMemo(
    () => [
      columns.accessor(customerName, {
        id: 'name',
        header: t('columns.customer'),
        cell: ({ row, getValue }) => (
          <RowTitle>
            <Link
              to="/stores/$storeId/customers/$customerId"
              params={{ storeId: store.id, customerId: row.original.id }}
              className="font-medium hover:underline"
            >
              {getValue()}
            </Link>
          </RowTitle>
        ),
      }),
      columns.accessor('email', { header: t('columns.email') }),
      columns.accessor('state', {
        header: t('columns.account'),
        cell: ({ getValue }) => <Badge tone={TONES[getValue()]}>{t(`states.${getValue()}`)}</Badge>,
      }),
      columns.accessor('marketing', {
        header: subscribers ? t('columns.agreed') : t('columns.marketing'),
        cell: ({ getValue }) => {
          const { accepted, changedAt, source } = getValue();
          if (!subscribers) return accepted ? t('subscribed') : t('notSubscribed');
          return changedAt === null || source === null
            ? ''
            : t('agreedOn', {
                date: formatters.date(new Date(changedAt)),
                source: tSources(messageKeyOf(source)),
              });
        },
      }),
      columns.accessor('ordersCount', {
        header: t('columns.orders'),
        cell: ({ getValue }) => formatters.number(getValue()),
      }),
      columns.accessor('totalSpent', {
        header: t('columns.spent'),
        cell: ({ getValue }) => {
          const { amount, currency } = getValue();
          return isCurrencyCode(currency) ? formatters.money(money(amount, currency)) : '';
        },
      }),
    ],
    [t, tSources, store.id, formatters, subscribers],
  );
  return (
    <DataTable
      data={customers}
      columns={definitions}
      getRowId={({ id }) => id}
      card={{ inline: ['email', 'state'], hidden: subscribers ? [] : ['marketing'] }}
      endColumns={['ordersCount', 'totalSpent']}
      caption={subscribers ? t('subscribersTitle') : t('title')}
      onOpenRow={(customer) => {
        void navigate({
          to: '/stores/$storeId/customers/$customerId',
          params: { storeId: store.id, customerId: customer.id },
        });
      }}
    />
  );
}
