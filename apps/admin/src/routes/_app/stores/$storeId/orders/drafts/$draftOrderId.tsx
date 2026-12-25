import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';

import { DraftLoader } from '../../../../../../orders/drafts/draft-loader.tsx';
import { RequirePermission } from '../../../../../../shell/require-permission.tsx';
import { useCurrentStore } from '../../route.tsx';

/** A draft order (ORD-008; P6.7.3). */
export const Route = createFileRoute('/_app/stores/$storeId/orders/drafts/$draftOrderId')({
  component: DraftPage,
});

function DraftPage(): JSX.Element {
  const store = useCurrentStore();
  const { api, ids } = Route.useRouteContext();
  const { draftOrderId } = Route.useParams();
  return (
    <RequirePermission store={store} permission="orders:read">
      <DraftLoader api={api} ids={ids} store={store} draftOrderId={draftOrderId} />
    </RequirePermission>
  );
}
