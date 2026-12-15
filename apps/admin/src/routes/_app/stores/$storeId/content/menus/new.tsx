import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';

import { MenuEditor } from '../../../../../../content/menu-editor.tsx';
import { RequirePermission } from '../../../../../../shell/require-permission.tsx';
import { useCurrentStore } from '../../route.tsx';

/** A new menu (CNT-001). */
export const Route = createFileRoute('/_app/stores/$storeId/content/menus/new')({
  component: NewMenuPage,
});

function NewMenuPage(): JSX.Element {
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  return (
    <RequirePermission store={store} permission="content:write">
      <MenuEditor api={api} storeId={store.id} menu={null} editable />
    </RequirePermission>
  );
}
