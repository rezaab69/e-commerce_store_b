import { ApiError } from '@sb/api-client';
import { QueryClient } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type { AdminApi } from './api.ts';
import { App } from './app.tsx';
import { PageSkeleton, RouteError } from './components/route-states.tsx';
import { LocaleProvider } from './i18n/locale-provider.tsx';
import { createAppRouter } from './router.ts';

const VERSION = { service: 'api', version: '1.2.3', commit: null };

const unused = (): Promise<never> => Promise.reject(new Error('not called by these tests'));

function stubApi(getVersion: AdminApi['getVersion']): AdminApi {
  return { getVersion, getHealth: unused, getReadiness: unused };
}

function renderApp(api: AdminApi, path = '/'): void {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const history = createMemoryHistory({ initialEntries: [path] });
  render(
    <App router={createAppRouter({ queryClient, api }, { history })} queryClient={queryClient} />,
  );
}

describe('the admin', () => {
  it('shows the API version, read through the typed client', async () => {
    const getVersion = vi.fn<AdminApi['getVersion']>(() => Promise.resolve(VERSION));
    renderApp(stubApi(getVersion));

    expect(await screen.findByText('Version 1.2.3')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Home' })).toBeTruthy();
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeTruthy();
    expect(screen.getByRole('main')).toBeTruthy();
    expect(getVersion).toHaveBeenCalledTimes(1);
  });

  it('says what to do when the API does not answer, and tries again', async () => {
    const user = userEvent.setup();
    const getVersion = vi
      .fn<AdminApi['getVersion']>()
      .mockRejectedValueOnce(
        new ApiError('down', { kind: 'network', operationId: 'getVersion', status: null }),
      )
      .mockResolvedValueOnce(VERSION);
    renderApp(stubApi(getVersion));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('The API did not answer');
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Version 1.2.3')).toBeTruthy();
  });

  it('shows a not-found page for an unknown address', async () => {
    renderApp(
      stubApi(() => Promise.resolve(VERSION)),
      '/nowhere',
    );

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go to Home' }).getAttribute('href')).toBe('/');
  });

  it('switches to the right-to-left pseudo-locale in development', async () => {
    const user = userEvent.setup();
    renderApp(stubApi(() => Promise.resolve(VERSION)));
    await screen.findByText('Version 1.2.3');
    expect(document.documentElement.dir).toBe('ltr');

    await user.click(screen.getByRole('combobox', { name: 'Language and direction' }));
    await user.click(await screen.findByRole('option', { name: /Pseudo-Bidi/ }));

    await waitFor(() => {
      expect(document.documentElement.dir).toBe('rtl');
    });
    expect(document.documentElement.lang).toBe('ar-XB');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('‮Home‬');
  });
});

describe('route states', () => {
  it('reports a failed route and retries it', async () => {
    const user = userEvent.setup();
    let fail = true;
    const rootRoute = createRootRoute({
      component: () => {
        if (fail) throw new Error('boom');
        return <p>Recovered</p>;
      },
      errorComponent: RouteError,
    });
    const router = createRouter({
      routeTree: rootRoute,
      history: createMemoryHistory({ initialEntries: ['/'] }),
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    render(
      <LocaleProvider>
        <RouterProvider router={router} />
      </LocaleProvider>,
    );

    expect(await screen.findByRole('heading', { name: 'Something went wrong' })).toBeTruthy();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Recovered')).toBeTruthy();
  });

  it('marks the loading skeleton as busy', () => {
    const { container } = render(<PageSkeleton />);
    expect(container.firstElementChild?.getAttribute('aria-busy')).toBe('true');
  });
});
