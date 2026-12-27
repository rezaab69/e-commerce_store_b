import { Badge, Button, PageHeader } from '@sb/ui';
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { Moment } from '../../components/facts.tsx';
import { Rows } from '../../components/rows.tsx';
import { LINK } from '../../components/store-rows.tsx';

export const Route = createFileRoute('/_console/visits')({ component: VisitsPage });

function VisitsPage(): JSX.Element {
  const t = useTranslations('visits');
  const { api } = Route.useRouteContext();
  const queryClient = useQueryClient();
  const { data, dataUpdatedAt } = useSuspenseQuery({
    queryKey: ['visits'],
    queryFn: () => api.listImpersonations({ query: {} }),
  });
  const end = useMutation({
    mutationFn: (impersonationId: string) => api.endImpersonation({ params: { impersonationId } }),
    onSettled: () => queryClient.invalidateQueries(),
  });
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <Rows
        caption={t('title')}
        empty={t('none')}
        rows={data.data}
        rowKey={({ id }) => id}
        columns={[
          {
            name: t('store'),
            cell: ({ storeId, storeName }) => (
              <Link to="/stores/$storeId" params={{ storeId }} className={LINK}>
                {storeName}
              </Link>
            ),
          },
          { name: t('who'), cell: ({ staffEmail }) => staffEmail },
          { name: t('reason'), cell: ({ reason }) => reason },
          {
            name: t('kind'),
            cell: ({ elevated }) =>
              elevated ? <Badge tone="warning">{t('elevated')}</Badge> : t('looks'),
          },
          { name: t('began'), cell: ({ createdAt }) => <Moment at={createdAt} /> },
          {
            name: t('ends'),
            cell: ({ endedAt, expiresAt, id }) =>
              endedAt !== null || Date.parse(expiresAt) <= dataUpdatedAt ? (
                <Moment at={endedAt ?? expiresAt} />
              ) : (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={end.isPending}
                  onClick={() => {
                    end.mutate(id);
                  }}
                >
                  {t('end')}
                </Button>
              ),
          },
        ]}
      />
    </>
  );
}
