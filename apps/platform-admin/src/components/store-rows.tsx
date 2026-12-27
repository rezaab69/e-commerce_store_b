import { Link } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import type { Answer } from '../api.ts';
import { Moment, State } from './facts.tsx';
import { Rows } from './rows.tsx';

export const LINK = 'font-medium text-accent underline';

export function StoreRows({
  stores,
}: {
  readonly stores: Answer<'listConsoleStores'>['data'];
}): JSX.Element {
  const t = useTranslations('stores');
  return (
    <Rows
      caption={t('title')}
      empty={t('none')}
      rows={stores}
      rowKey={({ id }) => id}
      columns={[
        {
          name: t('name'),
          cell: ({ id, name }) => (
            <Link to="/stores/$storeId" params={{ storeId: id }} className={LINK}>
              {name}
            </Link>
          ),
        },
        { name: t('handle'), cell: ({ handle }) => handle },
        { name: t('status'), cell: ({ status }) => <State value={status} /> },
        { name: t('organization'), cell: ({ organizationName }) => organizationName },
        { name: t('plan'), cell: ({ planCode }) => planCode ?? t('noPlan') },
        { name: t('created'), cell: ({ createdAt }) => <Moment at={createdAt} /> },
      ]}
    />
  );
}
