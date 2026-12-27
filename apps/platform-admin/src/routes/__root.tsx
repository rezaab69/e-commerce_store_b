import { createRootRouteWithContext, Outlet } from '@tanstack/react-router';

import { NotFound, RouteError } from '../components/route-states.tsx';
import type { RouterContext } from '../router-context.ts';

export const Route = createRootRouteWithContext<RouterContext>()({
  component: Outlet,
  errorComponent: RouteError,
  notFoundComponent: NotFound,
});
