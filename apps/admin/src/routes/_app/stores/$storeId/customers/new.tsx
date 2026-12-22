import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';

import { CustomerEditor } from '../../../../../customers/customer-editor.tsx';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useCurrentStore } from '../route.tsx';

/** A new customer (CUS-001). */
export const Route = createFileRoute('/_app/stores/$storeId/customers/new')({
  component: NewCustomerPage,
});

function NewCustomerPage(): JSX.Element {
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  return (
    <RequirePermission store={store} permission="customers:write">
      <CustomerEditor api={api} store={store} customer={null} />
    </RequirePermission>
  );
}
