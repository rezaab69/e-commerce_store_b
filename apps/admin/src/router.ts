import { createRouter, parseSearchWith, type RouterHistory } from '@tanstack/react-router';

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

/**
 * A value of the address as the router reads it, unless that would change it: `1e5` or a number too
 * long for JavaScript stays text. Apps send values that must come back to them as they were.
 */
function exactly(value: string): unknown {
  const parsed: unknown = JSON.parse(value);
  // The router puts quotes only around text that would read as something else, such as "42".
  if (typeof parsed === 'string') return isJson(parsed) ? parsed : value;
  return JSON.stringify(parsed) === value ? parsed : value;
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

function buildRouter(context: RouterContext, { history }: AppRouterOptions) {
  return createRouter({
    routeTree,
    context,
    ...(history === undefined ? {} : { history }),
    parseSearch: parseSearchWith(exactly),
    defaultPreload: 'intent',
    // Each route has an error boundary, a loading skeleton and a not-found state (§7.1).
    defaultErrorComponent: RouteError,
    defaultPendingComponent: PageSkeleton,
    // A page that takes longer than a blink says so; one that does not never flickers.
    defaultPendingMs: 200,
    defaultNotFoundComponent: NotFound,
    scrollRestoration: true,
  });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: AppRouter;
  }
}
