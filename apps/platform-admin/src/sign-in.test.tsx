import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { fakeApi, problem, session } from '../test/fake-api.ts';
import { renderConsole } from '../test/render.tsx';

afterEach(() => {
  vi.unstubAllGlobals();
});

const nobody = () => Promise.reject(problem(401));
const nothing = () => Promise.resolve(undefined);

describe('signing in to the console (P7.4.1)', () => {
  it('takes the password, then the code, and opens the figures', async () => {
    const api = fakeApi({
      getConsoleSession: nobody,
      signInToConsole: nothing,
      completeConsoleSignIn: () => Promise.resolve(session()),
    });
    const { router, user } = renderConsole('/', api);

    await user.type(await screen.findByLabelText('Email'), 'grace@example.com');
    await user.type(screen.getByLabelText('Password'), 'a long password');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.type(await screen.findByLabelText('Code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    await screen.findByRole('heading', { name: 'Figures' });
    expect(router.state.location.pathname).toBe('/');
    expect(api.completeConsoleSignIn.mock.lastCall?.[0]).toEqual({ body: { code: '123456' } });
  });

  it('says the same of a wrong password and of an account that is not staff', async () => {
    const { user } = renderConsole(
      '/sign-in',
      fakeApi({ getConsoleSession: nobody, signInToConsole: nobody }),
    );
    await user.type(await screen.findByLabelText('Email'), 'ada@example.com');
    await user.type(screen.getByLabelText('Password'), 'a long password');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'or the account may not use the console',
    );
  });

  it('starts again when the code came too late', async () => {
    const { user } = renderConsole(
      '/sign-in',
      fakeApi({
        getConsoleSession: nobody,
        signInToConsole: nothing,
        completeConsoleSignIn: nobody,
      }),
    );
    await user.type(await screen.findByLabelText('Email'), 'grace@example.com');
    await user.type(screen.getByLabelText('Password'), 'a long password');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.type(await screen.findByLabelText('Code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByText('Your session has ended. Sign in again.');
    expect(screen.getByLabelText<HTMLInputElement>('Password').value).toBe('');
  });

  it('goes to the single sign-on provider, and asks for the code after it', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { assign, origin: 'http://localhost', href: 'http://localhost/' });
    const api = fakeApi({
      getConsoleSession: nobody,
      getConsoleSignInProvider: () => Promise.resolve({ provider: { name: 'Keycloak' } }),
      startConsoleExternalSignIn: () => Promise.resolve({ redirectUrl: 'https://id.example.com' }),
      completeConsoleExternalSignIn: nothing,
    });
    const { router, user } = renderConsole('/sign-in', api);
    await user.click(await screen.findByRole('button', { name: 'Sign in with Keycloak' }));
    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith('https://id.example.com');
    });

    await router.navigate({ to: '/sign-in/external', search: { code: 'c', state: 's' } });
    await screen.findByLabelText('Code');
    expect(api.completeConsoleExternalSignIn).toHaveBeenCalledTimes(1);
  });

  it('explains a refusal of the provider', async () => {
    renderConsole('/sign-in/external?error=access_denied', fakeApi({ getConsoleSession: nobody }));
    expect((await screen.findByRole('alert')).textContent).toContain('did not sign you in');
  });

  it('leads back to signing in when the session ends, and signs out', async () => {
    const { router, user } = renderConsole('/stores', fakeApi({ listConsoleStores: nobody }));
    await screen.findByText('Your session has ended. Sign in again.');
    expect(router.state.location.pathname).toBe('/sign-in');

    const next = renderConsole('/staff');
    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    await waitFor(() => {
      expect(next.router.state.location.pathname).toBe('/sign-in');
    });
    expect(next.api.signOutOfConsole).toHaveBeenCalledTimes(1);
  });
});
