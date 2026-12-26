import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, notFound, Outlet } from '@tanstack/react-router';
import { type JSX, useEffect } from 'react';

import { meQuery, type MeStore } from '../../../../api.ts';
import { AppShell } from '../../../../shell/app-shell.tsx';
import { NeedsMfa } from '../../../../stores/needs-mfa.tsx';
import { StoreNotice } from '../../../../stores/store-notice.tsx';
import { rememberStore } from '../../../../shell/last-store.ts';

/**
 * A store's admin, in the shell. A store the user cannot open is not found, exactly like one
 * that does not exist (API design §5).
 */
export const Route = createFileRoute('/_app/stores/$storeId')({
  beforeLoad: async ({ context: { queryClient, api }, params }) => {
    const me = await queryClient.query({ ...meQuery(api), staleTime: 'static' });
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- the router's not-found
    if (!me.stores.some(({ id }) => id === params.storeId)) throw notFound();
  },
  component: StoreAdmin,
});

function StoreAdmin(): JSX.Element {
  const { api } = Route.useRouteContext();
  const { storeId } = Route.useParams();
  const { data: me } = useSuspenseQuery(meQuery(api));
  const store = me.stores.find(({ id }) => id === storeId) ?? null;

  useEffect(() => {
    rememberStore(storeId);
  }, [storeId]);

  return (
    <AppShell api={api} me={me} store={store}>
      {store === null ? null : <StoreNotice api={api} store={store} />}
      {store?.needsMfa === true ? <NeedsMfa store={store} /> : <Outlet />}
    </AppShell>
  );
}

/** The store of the current page, from `GET /me`, with the user's permissions in it. */
export function useCurrentStore(): MeStore {
  const { api } = Route.useRouteContext();
  const { storeId } = Route.useParams();
  const { data: me } = useSuspenseQuery(meQuery(api));
  const store = me.stores.find(({ id }) => id === storeId);
  // The route's guard has checked it; it can vanish only when `GET /me` changes, as on removal.
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- the router's not-found
  if (store === undefined) throw notFound();
  return store;
}
