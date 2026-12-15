import { LoadingState, Skeleton } from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { menuQuery } from '../../../../../../api.ts';
import { RouteError } from '../../../../../../components/route-states.tsx';
import { MenuEditor } from '../../../../../../content/menu-editor.tsx';
import { can } from '../../../../../../shell/navigation.ts';
import { RequirePermission } from '../../../../../../shell/require-permission.tsx';
import { useCurrentStore } from '../../route.tsx';

/** A menu (CNT-001, P3.6.2). */
export const Route = createFileRoute('/_app/stores/$storeId/content/menus/$menuId')({
  component: MenuPage,
});

function MenuPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="content:read">
      <MenuLoader />
    </RequirePermission>
  );
}

function MenuLoader(): JSX.Element {
  const t = useTranslations('admin.menus.editor');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const { menuId } = Route.useParams();
  const menu = useQuery(menuQuery(api, store.id, menuId));
  if (menu.isError) {
    return <RouteError error={menu.error} reset={() => void menu.refetch()} />;
  }
  if (menu.isPending) {
    return (
      <LoadingState label={t('loading')}>
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </LoadingState>
    );
  }
  return (
    <MenuEditor
      key={menu.data.id}
      api={api}
      storeId={store.id}
      menu={menu.data}
      editable={can(store, 'content:write')}
    />
  );
}
