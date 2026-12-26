import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';

import { PageLoader } from '../../../../../../content/document-pages.tsx';
import { RequirePermission } from '../../../../../../shell/require-permission.tsx';
import { useCurrentStore } from '../../route.tsx';

/** A page of the store (CNT-002). */
export const Route = createFileRoute('/_app/stores/$storeId/content/pages/$pageId')({
  component: OnePage,
});

function OnePage(): JSX.Element {
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const { pageId } = Route.useParams();
  return (
    <RequirePermission store={store} permission="content:read">
      <PageLoader key={pageId} api={api} store={store} pageId={pageId} />
    </RequirePermission>
  );
}
