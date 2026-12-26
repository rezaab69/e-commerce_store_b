import { createFileRoute, Outlet, redirect, useRouter } from '@tanstack/react-router';
import { type JSX, useEffect } from 'react';

import { SESSION_KEY, sessionQuery } from '../api.ts';
import { Shell } from '../components/shell.tsx';
import { statusOf } from '../errors.ts';
import { useSession } from '../session.ts';

/** Every page but signing in. */
export const Route = createFileRoute('/_console')({
  beforeLoad: async ({ context: { api, queryClient } }) => {
    try {
      await queryClient.query({ ...sessionQuery(api), staleTime: 'static' });
    } catch (error) {
      if (statusOf(error) !== 401) throw error;
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- the router's redirect
      throw redirect({ to: '/sign-in', replace: true });
    }
  },
  component: Console,
});

function Console(): JSX.Element {
  useSessionEnd();
  return (
    <Shell session={useSession()}>
      <Outlet />
    </Shell>
  );
}

/** Half an hour of nothing ends a session: whatever is refused for it leads back to signing in. */
function useSessionEnd(): void {
  const router = useRouter();
  useEffect(() => {
    const { queryClient } = router.options.context;
    const leave = (error: unknown) => {
      // The session is gone once it was handled: several calls may be refused at the same time.
      if (statusOf(error) !== 401 || queryClient.getQueryData(SESSION_KEY) === undefined) return;
      queryClient.removeQueries({ queryKey: SESSION_KEY });
      void router.navigate({ to: '/sign-in', search: { ended: true }, replace: true }).then(() => {
        queryClient.clear();
      });
    };
    const stops = [
      queryClient.getQueryCache().subscribe((event) => {
        if (event.type === 'updated' && event.action.type === 'error') leave(event.action.error);
      }),
      queryClient.getMutationCache().subscribe((event) => {
        if (event.type === 'updated' && event.action.type === 'error') leave(event.action.error);
      }),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, [router]);
}
