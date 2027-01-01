import { MENUS_MAX } from '@sb/contracts';
import {
  Button,
  DataTable,
  dataTableColumns,
  EmptyState,
  LoadingState,
  Page,
  PageHeader,
  RowTitle,
  Skeleton,
} from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { MenuIcon } from 'lucide-react';
import { type JSX, useMemo } from 'react';
import { useTranslations } from 'use-intl';

import { type Answer, menusQuery } from '../../../../../../api.ts';
import { ListFailed } from '../../../../../../lists/list-failed.tsx';
import { can } from '../../../../../../shell/navigation.ts';
import { RequirePermission } from '../../../../../../shell/require-permission.tsx';
import { useStoreFormatters } from '../../../../../../stores/use-store-formatters.ts';
import { useCurrentStore } from '../../route.tsx';

type MenuSummary = Answer<'listMenus'>['data'][number];

/** Content → Menus (CNT-001, P3.6.2): the store's menus; a theme shows them by handle. */
export const Route = createFileRoute('/_app/stores/$storeId/content/menus/')({
  component: MenusPage,
});

function MenusPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="content:read">
      <Menus />
    </RequirePermission>
  );
}

function Menus(): JSX.Element {
  const t = useTranslations('admin.menus');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const menus = useQuery(menusQuery(api, store.id));
  const full = (menus.data?.data.length ?? 0) >= MENUS_MAX;
  const add = can(store, 'content:write') ? (
    full ? (
      <Button disabled title={t('full', { maximum: MENUS_MAX })}>
        {t('add')}
      </Button>
    ) : (
      <Button asChild>
        <Link to="/stores/$storeId/content/menus/new" params={{ storeId: store.id }}>
          {t('add')}
        </Link>
      </Button>
    )
  ) : undefined;
  return (
    <Page>
      <PageHeader title={t('title')} description={t('description')} actions={add ?? null} />
      {menus.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </LoadingState>
      ) : menus.isError ? (
        <ListFailed error={menus.error} retry={() => void menus.refetch()} />
      ) : menus.data.data.length === 0 ? (
        <EmptyState
          icon={<MenuIcon aria-hidden />}
          title={t('emptyTitle')}
          description={t('emptyDescription')}
          action={add}
        />
      ) : (
        <MenuTable menus={menus.data.data} />
      )}
    </Page>
  );
}

const columns = dataTableColumns<MenuSummary>();

function MenuTable({ menus }: { readonly menus: readonly MenuSummary[] }): JSX.Element {
  const t = useTranslations('admin.menus');
  const store = useCurrentStore();
  const formatters = useStoreFormatters();
  const navigate = useNavigate();
  const definitions = useMemo(
    () => [
      columns.accessor('title', {
        header: t('columns.menu'),
        cell: ({ row }) => (
          <RowTitle>
            <Link
              to="/stores/$storeId/content/menus/$menuId"
              params={{ storeId: store.id, menuId: row.original.id }}
              className="font-medium hover:underline"
            >
              {row.original.title}
            </Link>
          </RowTitle>
        ),
      }),
      columns.accessor('handle', {
        header: t('columns.handle'),
        cell: ({ getValue }) => (
          <code dir="ltr" className="text-sm">
            {getValue()}
          </code>
        ),
      }),
      columns.accessor('itemCount', {
        header: t('columns.items'),
        cell: ({ getValue }) => formatters.number(getValue()),
      }),
      columns.accessor('updatedAt', {
        header: t('columns.updated'),
        cell: ({ getValue }) => (
          <span className="whitespace-nowrap">{formatters.date(new Date(getValue()))}</span>
        ),
      }),
    ],
    [t, store.id, formatters],
  );
  return (
    <DataTable
      data={menus}
      columns={definitions}
      getRowId={({ id }) => id}
      endColumns={['itemCount']}
      card={{ hidden: ['updatedAt'] }}
      caption={t('title')}
      onOpenRow={(menu) => {
        void navigate({
          to: '/stores/$storeId/content/menus/$menuId',
          params: { storeId: store.id, menuId: menu.id },
        });
      }}
    />
  );
}
