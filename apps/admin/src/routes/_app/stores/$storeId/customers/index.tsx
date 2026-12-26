import { createFileRoute, useNavigate } from '@tanstack/react-router';
import type { JSX } from 'react';

import { CustomerList } from '../../../../../customers/customer-list.tsx';
import { customerSearch } from '../../../../../customers/customer-search.ts';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useCurrentStore } from '../route.tsx';

/** The customer list (CUS-001, P4.3.6). */
export const Route = createFileRoute('/_app/stores/$storeId/customers/')({
  validateSearch: customerSearch,
  component: CustomersPage,
});

function CustomersPage(): JSX.Element {
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <RequirePermission store={store} permission="customers:read">
      <CustomerList
        api={api}
        store={store}
        search={search}
        onSearch={(change) => {
          void navigate({ search: change });
        }}
      />
    </RequirePermission>
  );
}
