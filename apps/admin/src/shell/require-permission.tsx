import type { Permission } from '@sb/contracts';
import type { JSX, ReactNode } from 'react';

import type { MeStore } from '../api.ts';
import { NoAccess } from '../components/route-states.tsx';
import { can } from './navigation.ts';

/**
 * Renders a screen only for a role with `permission`; others see the no-access page, which says
 * who can change that (UX §5 "Permissions"). The API refuses them in any case.
 */
export function RequirePermission({
  store,
  permission,
  children,
}: {
  readonly store: MeStore;
  readonly permission: Permission;
  readonly children: ReactNode;
}): JSX.Element {
  return can(store, permission) ? <>{children}</> : <NoAccess />;
}
