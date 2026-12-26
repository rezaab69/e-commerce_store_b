import { STORE_STATUSES } from '@sb/contracts';
import { PageHeader, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@sb/ui';
import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import { SearchBox } from '../../../components/search-box.tsx';
import { StoreRows } from '../../../components/store-rows.tsx';

const ANY = 'any';

export const Route = createFileRoute('/_console/stores/')({
  validateSearch: z.object({
    q: z.coerce.string().max(200).optional().catch(undefined),
    status: z.enum(STORE_STATUSES).optional().catch(undefined),
  }),
  component: StoresPage,
});

function StoresPage(): JSX.Element {
  const t = useTranslations('stores');
  const { api } = Route.useRouteContext();
  const { q = '', status } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { data } = useSuspenseQuery({
    queryKey: ['stores', q, status],
    queryFn: () =>
      api.listConsoleStores({ query: { q, ...(status === undefined ? {} : { status }) } }),
  });
  return (
    <>
      <PageHeader title={t('title')} />
      <SearchBox
        help={t('searchHelp')}
        value={q}
        onSearch={(next) => {
          void navigate({ search: { q: next, status } });
        }}
      >
        <Select
          value={status ?? ANY}
          onValueChange={(next) => {
            void navigate({
              search: { q, status: STORE_STATUSES.find((each) => each === next) },
            });
          }}
        >
          <SelectTrigger aria-label={t('status')} className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>{t('anyStatus')}</SelectItem>
            {STORE_STATUSES.map((each) => (
              <SelectItem key={each} value={each}>
                {each.replaceAll('_', ' ')}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SearchBox>
      <StoreRows stores={data.data} />
    </>
  );
}
