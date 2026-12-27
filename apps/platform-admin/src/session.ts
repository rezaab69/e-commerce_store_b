import { useSuspenseQuery } from '@tanstack/react-query';
import { useRouteContext } from '@tanstack/react-router';

import { type PlatformRole, type Session, sessionQuery } from './api.ts';

/** The staff member who is signed in; the guard of the console's pages has asked for them. */
export function useSession(): Session {
  const { api } = useRouteContext({ from: '/_console' });
  return useSuspenseQuery(sessionQuery(api)).data;
}

/** What a route of the Platform API says of who may call it. */
interface StaffRoute {
  readonly staff?: readonly PlatformRole[] | undefined;
}

/** The contract decides, as in the API: a page or a button nobody may use is not shown. */
export function mayCall(role: PlatformRole, route: StaffRoute): boolean {
  return route.staff?.includes(role) === true;
}

export function useMayCall(): (route: StaffRoute) => boolean {
  const { role } = useSession();
  return (route) => mayCall(role, route);
}
