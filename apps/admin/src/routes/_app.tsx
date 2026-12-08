import { createFileRoute, Outlet, redirect } from '@tanstack/react-router';
import type { JSX } from 'react';

import { meQuery } from '../api.ts';
import { PageSkeleton } from '../components/route-states.tsx';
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
  pendingComponent: () => (
    <div className="p-4 md:p-6">
      <PageSkeleton />
    </div>
  ),
  component: SignedIn,
});

function SignedIn(): JSX.Element {
  return <Outlet />;
}
