import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';

import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { ThemesPage } from '../../../../../themes/theme-settings-page.tsx';
import { useCurrentStore } from '../route.tsx';

/** Online store → Themes (THM-004, THM-009; P3.6.4). */
export const Route = createFileRoute('/_app/stores/$storeId/online-store/themes')({
  component: ThemesRoute,
});

function ThemesRoute(): JSX.Element {
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  return (
    <RequirePermission store={store} permission="themes:read">
      <ThemesPage api={api} store={store} />
    </RequirePermission>
  );
}
