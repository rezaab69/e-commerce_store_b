import { createRouter, type RouterHistory } from '@tanstack/react-router';

import { NotFound, PageSkeleton, RouteError } from './components/route-states.tsx';
import type { RouterContext } from './router-context.ts';
import { routeTree } from './routeTree.gen.ts';

export type AppRouter = ReturnType<typeof buildRouter>;

export function createAppRouter(context: RouterContext, history?: RouterHistory): AppRouter {
  return buildRouter(context, history);
}

function buildRouter(context: RouterContext, history?: RouterHistory) {
  return createRouter({
    routeTree,
    context,
    ...(history === undefined ? {} : { history }),
    // Not on hover: a page that is only pointed at must not be in the audit log.
    defaultPreload: false,
    defaultErrorComponent: RouteError,
    defaultPendingComponent: PageSkeleton,
    defaultNotFoundComponent: NotFound,
    scrollRestoration: true,
  });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: AppRouter;
  }
}
