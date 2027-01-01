import { SEARCH_MAX_LENGTH } from '@sb/contracts';
import { systemClock } from '@sb/core';
import {
  Button,
  DataTable,
  dataTableColumns,
  EmptyState,
  LoadingState,
  Page,
  PageHeader,
  Pagination,
  RowTitle,
  Skeleton,
} from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { FileTextIcon, SearchXIcon } from 'lucide-react';
import { type JSX, useMemo, useState } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import { type Answer, pagesQuery } from '../../../../../../api.ts';
import { Visibility } from '../../../../../../content/visibility.tsx';
import { SearchBox } from '../../../../../../lists/filters.tsx';
import { ListFailed } from '../../../../../../lists/list-failed.tsx';
import {
  cursorSearchFields,
  firstPage,
  nextPage,
  previousPage,
} from '../../../../../../lists/pages.ts';
import { can } from '../../../../../../shell/navigation.ts';
import { RequirePermission } from '../../../../../../shell/require-permission.tsx';
import { useStoreFormatters } from '../../../../../../stores/use-store-formatters.ts';
import { useCurrentStore } from '../../route.tsx';

type PageSummary = Answer<'listPages'>['data'][number];

const pageSearch = z.object({
  q: z.string().trim().min(1).max(SEARCH_MAX_LENGTH).optional().catch(undefined),
  ...cursorSearchFields,
});

/** Content → Pages (CNT-002, P5.6.1). */
export const Route = createFileRoute('/_app/stores/$storeId/content/pages/')({
  validateSearch: pageSearch,
  component: PagesPage,
});

const PAGE_SIZE = 25;

function PagesPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="content:read">
      <Pages />
    </RequirePermission>
  );
}

function Pages(): JSX.Element {
  const t = useTranslations('admin.pages');
  const tLists = useTranslations('admin.lists');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const pages = useQuery(
    pagesQuery(api, store.id, {
      limit: PAGE_SIZE,
      ...(search.q === undefined ? {} : { q: search.q }),
      ...(search.cursor === undefined ? {} : { cursor: search.cursor }),
    }),
  );
  const add = can(store, 'content:write') ? (
    <Button asChild>
      <Link to="/stores/$storeId/content/pages/new" params={{ storeId: store.id }}>
        {t('add')}
      </Link>
    </Button>
  ) : undefined;
  return (
    <Page>
      <PageHeader title={t('title')} description={t('description')} actions={add ?? null} />
      <search>
        <SearchBox
          label={t('search')}
          value={search.q ?? ''}
          onSearch={(q) => {
            void navigate({
              search: (current) => firstPage({ ...current, q: q === '' ? undefined : q }),
            });
          }}
        />
      </search>
      {pages.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </LoadingState>
      ) : pages.isError ? (
        <ListFailed error={pages.error} retry={() => void pages.refetch()} />
      ) : pages.data.data.length === 0 ? (
        search.q === undefined ? (
          <EmptyState
            icon={<FileTextIcon aria-hidden />}
            title={t('emptyTitle')}
            description={t('emptyDescription')}
            action={add}
          />
        ) : (
          <EmptyState
            icon={<SearchXIcon aria-hidden />}
            title={t('noMatchTitle')}
            description={t('noMatchDescription')}
          />
        )
      ) : (
        <>
          <PageTable pages={pages.data.data} />
          <Pagination
            label={t('pagination')}
            previousLabel={tLists('previous')}
            nextLabel={tLists('next')}
            hasPrevious={search.cursor !== undefined}
            hasNext={pages.data.page.nextCursor !== null}
            onPrevious={() => {
              void navigate({ search: (current) => previousPage(current) });
            }}
            onNext={() => {
              const cursor = pages.data.page.nextCursor;
              if (cursor === null) return;
              void navigate({ search: (current) => nextPage(current, cursor) });
            }}
          />
        </>
      )}
    </Page>
  );
}

const columns = dataTableColumns<PageSummary>();

function PageTable({ pages }: { readonly pages: readonly PageSummary[] }): JSX.Element {
  const t = useTranslations('admin.pages');
  const store = useCurrentStore();
  const formatters = useStoreFormatters();
  const navigate = useNavigate();
  const [now] = useState(() => systemClock.now());
  const definitions = useMemo(
    () => [
      columns.accessor('title', {
        header: t('columns.page'),
        cell: ({ row }) => (
          <RowTitle>
            <Link
              to="/stores/$storeId/content/pages/$pageId"
              params={{ storeId: store.id, pageId: row.original.id }}
              className="font-medium hover:underline"
            >
              {row.original.title}
            </Link>
          </RowTitle>
        ),
      }),
      columns.accessor('handle', {
        header: t('columns.address'),
        cell: ({ getValue }) => (
          <code dir="ltr" className="text-sm">
            {`/pages/${getValue()}`}
          </code>
        ),
      }),
      columns.accessor('publishedAt', {
        header: t('columns.visibility'),
        cell: ({ getValue }) => <Visibility publishedAt={getValue()} now={now} />,
      }),
      columns.accessor('updatedAt', {
        header: t('columns.updated'),
        cell: ({ getValue }) => (
          <span className="whitespace-nowrap">{formatters.date(new Date(getValue()))}</span>
        ),
      }),
    ],
    [t, store.id, formatters, now],
  );
  return (
    <DataTable
      data={pages}
      columns={definitions}
      getRowId={({ id }) => id}
      card={{ inline: ['publishedAt'], hidden: ['updatedAt'] }}
      caption={t('title')}
      onOpenRow={(page) => {
        void navigate({
          to: '/stores/$storeId/content/pages/$pageId',
          params: { storeId: store.id, pageId: page.id },
        });
      }}
    />
  );
}
