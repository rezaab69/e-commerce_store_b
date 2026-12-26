// Renders the whole console at an address, with its real router and query cache, over a fake API.
import { createMemoryHistory } from '@tanstack/react-router';
import { render } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';

import { App } from '../src/app.tsx';
import { createConsoleQueryClient } from '../src/query-client.ts';
import { type AppRouter, createAppRouter } from '../src/router.ts';
import { type FakeApi, fakeApi } from './fake-api.ts';

export interface RenderedConsole {
  readonly api: FakeApi;
  readonly router: AppRouter;
  readonly user: ReturnType<typeof userEvent.setup>;
}

export function renderConsole(path: string, api: FakeApi = fakeApi()): RenderedConsole {
  const queryClient = createConsoleQueryClient();
  const history = createMemoryHistory({ initialEntries: [path] });
  const router = createAppRouter({ api, queryClient }, history);
  const user = userEvent.setup();
  render(<App router={router} queryClient={queryClient} />);
  return { api, router, user };
}
