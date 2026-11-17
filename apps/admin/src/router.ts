import { createRouter, type RouterHistory } from '@tanstack/react-router';

import { NotFound, PageSkeleton, RouteError } from './components/route-states.tsx';
import type { RouterContext } from './router-context.ts';
import { routeTree } from './routeTree.gen.ts';

export interface AppRouterOptions {
  /** Defaults to the browser's history; tests pass a memory history. */
  readonly history?: RouterHistory;
}

export type AppRouter = ReturnType<typeof buildRouter>;

export function createAppRouter(context: RouterContext, options: AppRouterOptions = {}): AppRouter {
  return buildRouter(context, options);
}

function buildRouter(context: RouterContext, { history }: AppRouterOptions) {
  return createRouter({
    routeTree,
    context,
    ...(history === undefined ? {} : { history }),
    defaultPreload: 'intent',
    // Each route has an error boundary, a loading skeleton and a not-found state (§7.1).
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
