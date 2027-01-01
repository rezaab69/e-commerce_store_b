// Renders the whole admin at an address, with its real router, query cache and error handling,
// over a fake API.
import { createUuidV7Generator } from '@sb/core';
import { createMemoryHistory } from '@tanstack/react-router';
import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';

import { App } from '../src/app.tsx';
import { createAdminQueryClient } from '../src/query-client.ts';
import { type AppRouter, createAppRouter } from '../src/router.ts';
import { createStepUp } from '../src/step-up.ts';
import { type FakeApi, fakeApi } from './fake-api.ts';

export interface RenderedAdmin {
  readonly api: FakeApi;
  readonly router: AppRouter;
  readonly user: ReturnType<typeof userEvent.setup>;
}

export function renderAdmin(path: string, api: FakeApi = fakeApi()): RenderedAdmin {
  const { queryClient, setHandlers } = createAdminQueryClient();
  const stepUp = createStepUp();
  const history = createMemoryHistory({ initialEntries: [path] });
  const router = createAppRouter(
    {
      queryClient,
      api: stepUp.wrap(api),
      stepUp,
      setApiErrorHandlers: setHandlers,
      ids: createUuidV7Generator(),
    },
    { history },
  );
  const user = userEvent.setup();
  render(<App router={router} queryClient={queryClient} />);
  return { api, router, user };
}

/** Chooses an action of a page that is in its menu "More" rather than beside the title. */
export async function chooseMore(user: RenderedAdmin['user'], action: string): Promise<void> {
  await user.click(await screen.findByRole('button', { name: 'More' }));
  await user.click(await screen.findByRole('menuitem', { name: action }));
}
