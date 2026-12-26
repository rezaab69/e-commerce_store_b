import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';

import { PageLoader } from '../../../../../../content/document-pages.tsx';
import { RequirePermission } from '../../../../../../shell/require-permission.tsx';
import { useCurrentStore } from '../../route.tsx';

/** A new page (CNT-002). */
export const Route = createFileRoute('/_app/stores/$storeId/content/pages/new')({
  component: NewPage,
});

function NewPage(): JSX.Element {
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  return (
    <RequirePermission store={store} permission="content:write">
      <PageLoader api={api} store={store} pageId={null} />
    </RequirePermission>
  );
}
