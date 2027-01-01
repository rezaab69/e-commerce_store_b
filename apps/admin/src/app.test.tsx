import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { analystMe, fakeApi, homeOnlyMe, IDS, me, problem, signedIn } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';
import { PageSkeleton, RouteError } from './components/route-states.tsx';
import { LocaleProvider } from './i18n/locale-provider.tsx';

const HOME = `/stores/${IDS.store}`;

afterEach(() => {
  localStorage.clear();
});

describe('signing in', () => {
  it('sends a visitor without a session to sign in, and back where they were', async () => {
    let hasSession = false;
    const api = fakeApi({
      getMe: () => (hasSession ? Promise.resolve(me()) : Promise.reject(problem(401))),
      signIn: () => {
        hasSession = true;
        return Promise.resolve(signedIn());
      },
    });
    const { router, user } = renderAdmin(`${HOME}/settings/general`, api);

    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeTruthy();
    expect(router.state.location.search).toMatchObject({
      redirect: `${HOME}/settings/general`,
    });
    // A first visit is not an ended session.
    expect(screen.queryByText('Your session has ended')).toBeNull();

    await user.type(screen.getByLabelText('Email'), 'ada@example.com');
    await user.type(screen.getByLabelText('Password'), 'correct horse battery');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'General' })).toBeTruthy();
    expect(api.signIn).toHaveBeenCalledWith({
      body: { email: 'ada@example.com', password: 'correct horse battery' },
    });
  });

  it('says when the email address or password is wrong', async () => {
    const api = fakeApi({
      getMe: () => Promise.reject(problem(401)),
      signIn: () => Promise.reject(problem(401)),
    });
    const { user } = renderAdmin('/sign-in', api);

    await user.type(await screen.findByLabelText('Email'), 'ada@example.com');
    await user.type(screen.getByLabelText('Password'), 'wrong');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect((await screen.findByRole('alert')).textContent).toContain(
      'The email address or password is incorrect',
    );
  });

  it('describes invalid fields before calling the API', async () => {
    const api = fakeApi({ getMe: () => Promise.reject(problem(401)) });
    const { user } = renderAdmin('/sign-in', api);

    await user.click(await screen.findByRole('button', { name: 'Sign in' }));

    const email = screen.getByLabelText('Email');
    expect(email.getAttribute('aria-invalid')).toBe('true');
    expect(await screen.findByText('Enter an email address like name@example.com.')).toBeTruthy();
    expect(screen.getByText('Enter your password.')).toBeTruthy();
    expect(document.activeElement).toBe(email);
    expect(api.signIn).not.toHaveBeenCalled();
  });

  it('does not follow a redirect to another site', async () => {
    const api = fakeApi({
      getMe: () => Promise.reject(problem(401)),
      signIn: () => Promise.resolve(signedIn()),
    });
    const { router, user } = renderAdmin('/sign-in?redirect=https%3A%2F%2Fevil.example', api);
    api.getMe.mockImplementation(() => Promise.resolve(me()));

    await user.type(await screen.findByLabelText('Email'), 'ada@example.com');
    await user.type(screen.getByLabelText('Password'), 'correct horse battery');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(HOME);
    });
  });
});

describe('the app shell', () => {
  it('opens the last store, with navigation for what the role may do', async () => {
    const { router, user } = renderAdmin('/');

    expect(await screen.findByRole('heading', { level: 1, name: 'Home' })).toBeTruthy();
    expect(router.state.location.pathname).toBe(HOME);
    expect(screen.getByText('Welcome, Ada Lovelace.')).toBeTruthy();
    const navigation = screen.getByRole('navigation', { name: 'Main' });
    const main = screen.getByRole('main');
    expect(screen.getByRole('link', { name: 'Skip to main content' })).toBeTruthy();
    // The settings are one entry; their page has them in groups.
    await user.click(within(navigation).getByRole('link', { name: 'Settings' }));
    expect(await within(main).findByRole('link', { name: /^General/u })).toBeTruthy();
    expect(within(main).getByRole('link', { name: /^Staff & permissions/u })).toBeTruthy();
  });

  it('sends a user without stores to create one', async () => {
    const { router } = renderAdmin(
      '/',
      fakeApi({ getMe: () => Promise.resolve(me({ stores: [] })) }),
    );

    expect(await screen.findByRole('heading', { level: 1, name: 'Create a store' })).toBeTruthy();
    expect(router.state.location.pathname).toBe('/stores/new');
  });

  it('shows a staff member only what their role opens, and no access elsewhere', async () => {
    const api = fakeApi({ getMe: () => Promise.resolve(homeOnlyMe()) });
    const { router, user } = renderAdmin(HOME, api);

    expect(await screen.findByRole('heading', { level: 1, name: 'Home' })).toBeTruthy();
    const navigation = screen.getByRole('navigation', { name: 'Main' });
    expect(within(navigation).queryByRole('link', { name: 'Settings' })).toBeNull();
    expect(within(navigation).queryByRole('link', { name: 'General' })).toBeNull();
    // The setup guide, but nothing in it they could do.
    const guide = await screen.findByRole('region', { name: 'Set up your store' });
    expect(within(guide).queryAllByRole('link')).toEqual([]);

    await router.navigate({
      to: '/stores/$storeId/settings/general',
      params: { storeId: IDS.store },
    });
    expect(
      await screen.findByRole('heading', { name: 'You don’t have access to this page' }),
    ).toBeTruthy();
    expect(api.getGeneralSettings).not.toHaveBeenCalled();

    await router.navigate({ to: '/stores/$storeId/settings', params: { storeId: IDS.store } });
    expect(
      await screen.findByRole('heading', { name: 'You don’t have access to this page' }),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Account of Ada Lovelace' }));
    expect(await screen.findByRole('menuitem', { name: 'Sign out' })).toBeTruthy();
  });

  it('lets an Analyst read the settings, but offers no step they cannot take', async () => {
    const api = fakeApi({ getMe: () => Promise.resolve(analystMe()) });
    const { router, user } = renderAdmin(HOME, api);

    expect(await screen.findByRole('heading', { level: 1, name: 'Home' })).toBeTruthy();
    const navigation = screen.getByRole('navigation', { name: 'Main' });
    // The guide says how far the store is; its steps are changes, and so is the launch.
    const guide = await screen.findByRole('region', { name: 'Set up your store' });
    expect(within(guide).queryAllByRole('link')).toEqual([]);
    expect(within(guide).queryByRole('button', { name: 'Launch store' })).toBeNull();

    await user.click(within(navigation).getByRole('link', { name: 'Settings' }));
    const main = screen.getByRole('main');
    expect(await within(main).findByRole('link', { name: /^General/u })).toBeTruthy();
    expect(within(main).queryByRole('link', { name: /^Staff & permissions/u })).toBeNull();

    await router.navigate({
      to: '/stores/$storeId/settings/staff',
      params: { storeId: IDS.store },
    });
    expect(
      await screen.findByRole('heading', { name: 'You don’t have access to this page' }),
    ).toBeTruthy();
    expect(api.listMembers).not.toHaveBeenCalled();
  });

  it('treats a store the user cannot open as not found', async () => {
    renderAdmin(`/stores/${IDS.otherStore}`);

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeTruthy();
  });

  it('shows a not-found page for an unknown address', async () => {
    renderAdmin('/nowhere');

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go to Home' }).getAttribute('href')).toBe('/');
  });

  it('switches stores and signs out from the menus', async () => {
    const second = { ...me().stores[0]!, id: IDS.otherStore, name: 'Contoso Candles' };
    const api = fakeApi({
      getMe: () => Promise.resolve(me({ stores: [...me().stores, second] })),
    });
    const { router, user } = renderAdmin(HOME, api);

    await user.click(await screen.findByRole('button', { name: /Switch store/ }));
    await user.click(await screen.findByRole('menuitemradio', { name: 'Contoso Candles' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/stores/${IDS.otherStore}`);
    });

    await user.click(screen.getByRole('button', { name: 'Account of Ada Lovelace' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Sign out' }));
    expect(await screen.findByText('You have signed out.')).toBeTruthy();
    expect(api.signOut).toHaveBeenCalledTimes(1);
  });

  it('asks to sign in again when the session ends while in use', async () => {
    const api = fakeApi();
    const { router } = renderAdmin(HOME, api);
    await screen.findByRole('heading', { level: 1, name: 'Home' });

    api.getGeneralSettings.mockImplementation(() => Promise.reject(problem(401)));
    await router.navigate({
      to: '/stores/$storeId/settings/general',
      params: { storeId: IDS.store },
    });

    expect(await screen.findByText('Your session has ended')).toBeTruthy();
    expect(router.state.location.search).toMatchObject({
      expired: true,
      redirect: `${HOME}/settings/general`,
    });
  });

  it('switches to the right-to-left pseudo-locale in development', async () => {
    const { user } = renderAdmin(HOME);
    await screen.findByRole('heading', { level: 1, name: 'Home' });
    expect(document.documentElement.dir).toBe('ltr');

    await user.click(screen.getByRole('combobox', { name: 'Language' }));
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
    const { container } = render(
      <LocaleProvider>
        <PageSkeleton />
      </LocaleProvider>,
    );
    expect(container.querySelector('[aria-busy="true"]')).toBeTruthy();
  });
});
