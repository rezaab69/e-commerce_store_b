import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';

import { DraftLoader } from '../../../../../../orders/drafts/draft-loader.tsx';
import { RequirePermission } from '../../../../../../shell/require-permission.tsx';
import { useCurrentStore } from '../../route.tsx';

/** A new draft order (ORD-008; P6.7.3). */
export const Route = createFileRoute('/_app/stores/$storeId/orders/drafts/new')({
  component: NewDraftPage,
});

function NewDraftPage(): JSX.Element {
  const store = useCurrentStore();
  const { api, ids } = Route.useRouteContext();
  return (
    <RequirePermission store={store} permission="orders:write">
      <DraftLoader api={api} ids={ids} store={store} draftOrderId={null} />
    </RequirePermission>
  );
}
