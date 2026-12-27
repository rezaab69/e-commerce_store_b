import { PageHeader } from '@sb/ui';
import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import { Moment, State } from '../../../components/facts.tsx';
import { Rows } from '../../../components/rows.tsx';
import { SearchBox } from '../../../components/search-box.tsx';
import { LINK } from '../../../components/store-rows.tsx';

export const Route = createFileRoute('/_console/organizations/')({
  validateSearch: z.object({ q: z.coerce.string().max(200).optional().catch(undefined) }),
  component: OrganizationsPage,
});

function OrganizationsPage(): JSX.Element {
  const t = useTranslations('organizations');
  const { api } = Route.useRouteContext();
  const { q = '' } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { data } = useSuspenseQuery({
    queryKey: ['organizations', q],
    queryFn: () => api.listConsoleOrganizations({ query: { q } }),
  });
  return (
    <>
      <PageHeader title={t('title')} />
      <SearchBox
        help={t('searchHelp')}
        value={q}
        onSearch={(next) => {
          void navigate({ search: { q: next } });
        }}
      />
      <Rows
        caption={t('title')}
        empty={t('none')}
        rows={data.data}
        rowKey={({ id }) => id}
        columns={[
          {
            name: t('name'),
            cell: ({ id, name }) => (
              <Link to="/organizations/$orgId" params={{ orgId: id }} className={LINK}>
                {name}
              </Link>
            ),
          },
          { name: t('owner'), cell: ({ ownerEmail }) => ownerEmail },
          { name: t('stores'), cell: ({ storeCount }) => storeCount },
          { name: t('status'), cell: ({ status }) => <State value={status} /> },
          { name: t('created'), cell: ({ createdAt }) => <Moment at={createdAt} /> },
        ]}
      />
    </>
  );
}
