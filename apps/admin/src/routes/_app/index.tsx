import { createFileRoute, redirect } from '@tanstack/react-router';

import { meQuery } from '../../api.ts';
import { lastStore } from '../../shell/last-store.ts';

/**
 * The admin's address opens the store the user last opened, or their first; someone without a
 * store creates one (J1).
 */
export const Route = createFileRoute('/_app/')({
  beforeLoad: async ({ context: { queryClient, api } }) => {
    const me = await queryClient.query({ ...meQuery(api), staleTime: 'static' });
    const remembered = lastStore();
    const store = me.stores.find(({ id }) => id === remembered) ?? me.stores[0];
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- the router's redirect
    throw store === undefined
      ? redirect({ to: '/stores/new', replace: true })
      : redirect({ to: '/stores/$storeId', params: { storeId: store.id }, replace: true });
  },
});
