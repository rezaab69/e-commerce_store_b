import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Outlet, redirect } from '@tanstack/react-router';
import { type JSX, useEffect } from 'react';

import { meQuery } from '../api.ts';
import { useLocaleSettings } from '../i18n/locale-provider.tsx';
import { AgreementsPage } from '../legal/agreements-page.tsx';
import { ShellSkeleton } from '../shell/shell-skeleton.tsx';
import { SupportVisit } from '../shell/support-visit.tsx';
import { isUnauthenticated } from '../errors.ts';

/**
 * Every page that needs a session. Nobody signed in goes to sign in, and comes back here after.
 */
export const Route = createFileRoute('/_app')({
  beforeLoad: async ({ context: { queryClient, api }, location }) => {
    try {
      await queryClient.query({ ...meQuery(api), staleTime: 'static' });
    } catch (error) {
      if (isUnauthenticated(error)) {
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- the router's redirect
        throw redirect({ to: '/sign-in', search: { redirect: location.href }, replace: true });
      }
      throw error;
    }
  },
  // At once, and never an empty screen: the shell stands while the session is read.
  pendingMs: 0,
  pendingComponent: ShellSkeleton,
  component: SignedIn,
});

function SignedIn(): JSX.Element {
  const { api } = Route.useRouteContext();
  const { data: me } = useSuspenseQuery(meQuery(api));
  const support = me.support ?? null;
  const { setLocale } = useLocaleSettings();
  const { locale } = me.user;
  useEffect(() => {
    // The account's language, on every device. If it cannot be fetched, the one shown stays.
    setLocale(locale).catch(() => undefined);
  }, [locale, setLocale]);
  const agreements = me.agreements ?? [];
  if (support === null && agreements.length > 0) {
    return <AgreementsPage api={api} me={me} agreements={agreements} />;
  }
  return (
    <>
      {support === null ? null : (
        <SupportVisit api={api} support={support} storeName={me.stores[0]?.name ?? ''} />
      )}
      <Outlet />
    </>
  );
}
