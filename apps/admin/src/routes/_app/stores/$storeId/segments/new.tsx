import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';

import { SegmentEditor } from '../../../../../segments/segment-editor.tsx';
import { useMoneyConventions } from '../../../../../stores/use-store-formatters.ts';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useCurrentStore } from '../route.tsx';

/** A new customer segment (CUS-004). */
export const Route = createFileRoute('/_app/stores/$storeId/segments/new')({
  component: NewSegmentPage,
});

function NewSegmentPage(): JSX.Element {
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const conventions = useMoneyConventions();
  return (
    <RequirePermission store={store} permission="customers:write">
      {conventions === null ? null : (
        <SegmentEditor api={api} store={store} segment={null} conventions={conventions} />
      )}
    </RequirePermission>
  );
}
