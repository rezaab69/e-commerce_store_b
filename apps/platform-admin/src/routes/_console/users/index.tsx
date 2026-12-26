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

export const Route = createFileRoute('/_console/users/')({
  validateSearch: z.object({ q: z.coerce.string().max(200).optional().catch(undefined) }),
  component: UsersPage,
});

function UsersPage(): JSX.Element {
  const t = useTranslations('users');
  const { api } = Route.useRouteContext();
  const { q = '' } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { data } = useSuspenseQuery({
    queryKey: ['users', q],
    queryFn: () => api.listConsoleUsers({ query: { q } }),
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
            name: t('email'),
            cell: ({ email, id }) => (
              <Link to="/users/$userId" params={{ userId: id }} className={LINK}>
                {email}
              </Link>
            ),
          },
          { name: t('name'), cell: ({ name }) => name },
          { name: t('status'), cell: ({ status }) => <State value={status} /> },
          { name: t('created'), cell: ({ createdAt }) => <Moment at={createdAt} /> },
          { name: t('lastSignIn'), cell: ({ lastSignInAt }) => <Moment at={lastSignInAt} /> },
        ]}
      />
    </>
  );
}
