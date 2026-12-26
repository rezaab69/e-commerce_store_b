import { createRootRouteWithContext, Outlet } from '@tanstack/react-router';
import type { JSX } from 'react';

import { ApiErrorBridge } from '../components/api-error-bridge.tsx';
import { StepUpPrompt } from '../components/step-up-prompt.tsx';
import { NotFound, RouteError } from '../components/route-states.tsx';
import type { RouterContext } from '../router-context.ts';

export const Route = createRootRouteWithContext<RouterContext>()({
  component: Root,
  errorComponent: RouteError,
  notFoundComponent: NotFound,
});

/** Every page: the shared API error handling, then the public pages or the signed-in admin. */
function Root(): JSX.Element {
  const { api, setApiErrorHandlers, stepUp } = Route.useRouteContext();
  return (
    <>
      <ApiErrorBridge setHandlers={setApiErrorHandlers} />
      <Outlet />
      <StepUpPrompt api={api} stepUp={stepUp} />
    </>
  );
}
