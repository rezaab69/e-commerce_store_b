import { Badge, PageHeader } from '@sb/ui';
import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { Moment } from '../../components/facts.tsx';
import { Rows } from '../../components/rows.tsx';
import { LINK } from '../../components/store-rows.tsx';

export const Route = createFileRoute('/_console/staff')({ component: StaffPage });

function StaffPage(): JSX.Element {
  const t = useTranslations('staff');
  const roles = useTranslations('shell.roles');
  const { api } = Route.useRouteContext();
  const { data } = useSuspenseQuery({
    queryKey: ['staff'],
    queryFn: () => api.listPlatformStaff(),
  });
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <Rows
        caption={t('title')}
        empty={t('none')}
        rows={data.data}
        rowKey={({ userId }) => userId}
        columns={[
          {
            name: t('email'),
            cell: ({ email, userId }) => (
              <Link to="/users/$userId" params={{ userId }} className={LINK}>
                {email}
              </Link>
            ),
          },
          { name: t('name'), cell: ({ name }) => name },
          { name: t('role'), cell: ({ role }) => roles(role) },
          {
            name: t('access'),
            cell: ({ hasMfa, isActive }) =>
              !isActive ? (
                <Badge>{t('revoked')}</Badge>
              ) : hasMfa ? (
                <Badge tone="success">{t('active')}</Badge>
              ) : (
                <Badge tone="warning">{t('noMfa')}</Badge>
              ),
          },
          { name: t('changed'), cell: ({ updatedAt }) => <Moment at={updatedAt} /> },
        ]}
      />
    </>
  );
}
