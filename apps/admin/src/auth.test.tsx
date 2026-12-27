import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { analystMe, fakeApi, IDS, me, problem, storeOfMe } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';
import type { Answer } from './api.ts';

const signedOut = () => Promise.reject(problem(401));
const PASSWORD = 'correct horse battery';
/** What the API answers for a used or expired link. */
const INVALID_TOKEN = problem(422, {
  errors: [
    { path: 'token', code: 'invalid_token', message: 'The link is invalid or has expired.' },
  ],
});

describe('signing up', () => {
  it('creates the account, then asks to verify the address and can resend the link', async () => {
    const api = fakeApi({
      getMe: signedOut,
      signUp: () => Promise.resolve(undefined),
      resendVerificationEmail: () => Promise.resolve(undefined),
    });
    const { user } = renderAdmin('/sign-up', api);

    await user.type(await screen.findByLabelText('Your name'), 'Ada Lovelace');
    await user.type(screen.getByLabelText('Email'), 'ada@example.com');
    await user.type(screen.getByLabelText('Password'), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByRole('heading', { name: 'Check your inbox' })).toBeTruthy();
    expect(api.signUp).toHaveBeenCalledWith({
      body: { name: 'Ada Lovelace', email: 'ada@example.com', password: PASSWORD, locale: 'en' },
    });
    await user.click(screen.getByRole('button', { name: 'Send the link again' }));
    expect(await screen.findByText('A new link is on its way')).toBeTruthy();
  });

  it('offers the waiting list while sign-up is by invitation (P7.10.2)', async () => {
    const api = fakeApi({
      getMe: signedOut,
      signUp: () => Promise.reject(problem(403, { meta: { reason: 'by_invitation' } })),
    });
    const { user } = renderAdmin('/sign-up', api);
    await user.type(await screen.findByLabelText('Your name'), 'Ada');
    await user.type(screen.getByLabelText('Email'), 'ada@example.com');
    await user.type(screen.getByLabelText('Password'), 'correct horse battery');
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    await user.click(await screen.findByRole('button', { name: 'Join the waiting list' }));

    expect(await screen.findByRole('heading', { name: 'You are on the list' })).toBeTruthy();
    expect(api.joinWaitlist).toHaveBeenCalledWith({
      body: { email: 'ada@example.com', locale: 'en' },
    });
  });

  it('explains a password found in breaches', async () => {
    const api = fakeApi({
      getMe: signedOut,
      signUp: () =>
        Promise.reject(
          problem(422, { errors: [{ path: 'password', code: 'breached_password', message: 'x' }] }),
        ),
    });
    const { user } = renderAdmin('/sign-up', api);

    await user.type(await screen.findByLabelText('Your name'), 'Ada');
    await user.type(screen.getByLabelText('Email'), 'ada@example.com');
    await user.type(screen.getByLabelText('Password'), 'password1234');
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect(
      await screen.findByText('This password appears in known data breaches. Choose another one.'),
    ).toBeTruthy();
  });
});

describe('emailed links', () => {
  it('verifies the email address once, and continues to sign in', async () => {
    const api = fakeApi({ getMe: signedOut, verifyEmail: () => Promise.resolve(undefined) });
    const { user, router } = renderAdmin('/verify-email#token=abc', api);

    expect(await screen.findByRole('heading', { name: 'Email address verified' })).toBeTruthy();
    expect(api.verifyEmail).toHaveBeenCalledTimes(1);
    expect(api.verifyEmail).toHaveBeenCalledWith({ body: { token: 'abc' } });
    await user.click(screen.getByRole('link', { name: 'Continue to sign in' }));
    expect(
      await screen.findByText('Your email address is verified. Sign in to continue.'),
    ).toBeTruthy();
    expect(router.state.location.pathname).toBe('/sign-in');
  });

  it('offers a new link when the verification link does not work', async () => {
    const api = fakeApi({
      getMe: signedOut,
      verifyEmail: () => Promise.reject(INVALID_TOKEN),
      resendVerificationEmail: () => Promise.resolve(undefined),
    });
    const { user } = renderAdmin('/verify-email#token=used', api);

    expect(await screen.findByRole('heading', { name: 'This link does not work' })).toBeTruthy();
    await user.type(screen.getByLabelText('Email'), 'ada@example.com');
    await user.click(screen.getByRole('button', { name: 'Send a new link' }));
    expect(
      await screen.findByText('If an account has this address, a new link is on its way.'),
    ).toBeTruthy();
  });

  it('says when a link has no token', async () => {
    renderAdmin('/verify-email', fakeApi({ getMe: signedOut }));

    expect(await screen.findByText('The link is incomplete.')).toBeTruthy();
  });

  it('sends a reset link without saying whether the account exists', async () => {
    const api = fakeApi({
      getMe: signedOut,
      requestPasswordReset: () => Promise.resolve(undefined),
    });
    const { user } = renderAdmin('/forgot-password', api);

    await user.type(await screen.findByLabelText('Email'), 'nobody@example.com');
    await user.click(screen.getByRole('button', { name: 'Send reset link' }));

    expect(
      await screen.findByText('If an account has this address, a new link is on its way.'),
    ).toBeTruthy();
    expect(api.requestPasswordReset).toHaveBeenCalledWith({
      body: { email: 'nobody@example.com' },
    });
  });

  it('changes the password and asks to sign in with it', async () => {
    const api = fakeApi({ getMe: signedOut, resetPassword: () => Promise.resolve(undefined) });
    const { user, router } = renderAdmin('/reset-password#token=xyz', api);

    await user.type(await screen.findByLabelText('New password'), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Change password' }));

    expect(
      await screen.findByText('Your password has been changed. Sign in with the new one.'),
    ).toBeTruthy();
    expect(router.state.location.pathname).toBe('/sign-in');
    expect(api.resetPassword).toHaveBeenCalledWith({ body: { token: 'xyz', password: PASSWORD } });
  });

  it('asks for a new reset link when the link has expired', async () => {
    const api = fakeApi({
      getMe: signedOut,
      resetPassword: () => Promise.reject(INVALID_TOKEN),
    });
    const { user } = renderAdmin('/reset-password#token=old', api);

    await user.type(await screen.findByLabelText('New password'), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Change password' }));

    expect(await screen.findByText('The link has expired or was used already.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Get a new link' })).toBeTruthy();
  });
});

const PREVIEW: Answer<'previewInvitation'> = {
  email: 'grace@example.com',
  storeName: 'Northwind Lamps',
  organizationName: 'Northwind',
  inviterName: 'Ada Lovelace',
  role: { id: IDS.analystRole, key: 'analyst', name: 'Analyst' },
  status: 'pending',
  expiresAt: '2026-12-10T09:00:00.000Z',
  hasAccount: false,
};

const ACCEPTED: Answer<'acceptInvitation'> = {
  organizationId: IDS.organization,
  storeId: IDS.store,
  accountCreated: false,
};

describe('accepting an invitation', () => {
  it('creates the account of a new person and sends them to sign in', async () => {
    const api = fakeApi({
      getMe: signedOut,
      previewInvitation: () => Promise.resolve(PREVIEW),
      acceptInvitation: () => Promise.resolve(ACCEPTED),
    });
    const { user, router } = renderAdmin('/accept-invitation#token=tok', api);

    expect(await screen.findByRole('heading', { name: 'Join Northwind Lamps' })).toBeTruthy();
    expect(
      screen.getByText('Ada Lovelace invited you to help run this store as Analyst.'),
    ).toBeTruthy();
    await user.type(screen.getByLabelText('Your name'), 'Grace Hopper');
    await user.type(screen.getByLabelText('Password'), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Create account and join' }));

    expect(
      await screen.findByText('Your account is ready. Sign in to open the store.'),
    ).toBeTruthy();
    expect(router.state.location.search).toMatchObject({
      email: 'grace@example.com',
      redirect: `/stores/${IDS.store}`,
    });
    expect(api.acceptInvitation).toHaveBeenCalledWith({
      body: { token: 'tok', account: { name: 'Grace Hopper', password: PASSWORD } },
    });
  });

  it('accepts for the signed-in account it was sent to', async () => {
    let accepted = false;
    const grace = { ...me().user, email: 'grace@example.com', name: 'Grace Hopper' };
    const api = fakeApi({
      getMe: () =>
        Promise.resolve(
          accepted ? { ...analystMe(), user: grace } : me({ user: grace, stores: [] }),
        ),
      previewInvitation: () => Promise.resolve({ ...PREVIEW, hasAccount: true }),
      acceptInvitation: () => {
        accepted = true;
        return Promise.resolve(ACCEPTED);
      },
    });
    const { user, router } = renderAdmin('/accept-invitation#token=tok', api);

    expect(await screen.findByText('You are signed in as grace@example.com.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Accept invitation' }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/stores/${IDS.store}`);
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Home' })).toBeTruthy();
  });

  it('asks an existing account to sign in first, and another account to sign out', async () => {
    const api = fakeApi({
      getMe: signedOut,
      previewInvitation: () => Promise.resolve({ ...PREVIEW, hasAccount: true }),
    });
    renderAdmin('/accept-invitation#token=tok', api);

    const signIn = await screen.findByRole('link', { name: 'Sign in to accept' });
    expect(decodeURIComponent(signIn.getAttribute('href') ?? '')).toContain(
      '/accept-invitation#token=tok',
    );
  });

  it('tells another signed-in account to sign out', async () => {
    const api = fakeApi({
      getMe: () => Promise.resolve(me({ stores: [storeOfMe()] })),
      previewInvitation: () => Promise.resolve({ ...PREVIEW, hasAccount: true }),
      signOut: () => Promise.resolve(undefined),
    });
    const { user } = renderAdmin('/accept-invitation#token=tok', api);

    expect(
      await screen.findByText(
        'You are signed in as ada@example.com, but the invitation is for grace@example.com. Sign out, then open the link again.',
      ),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(api.signOut).toHaveBeenCalledTimes(1);
  });

  it('says when the invitation has expired or does not exist', async () => {
    const api = fakeApi({
      getMe: signedOut,
      previewInvitation: () => Promise.resolve({ ...PREVIEW, status: 'expired' }),
    });
    renderAdmin('/accept-invitation#token=tok', api);
    expect(await screen.findByText('This invitation has expired.')).toBeTruthy();
  });

  it('says when the invitation is not found', async () => {
    const api = fakeApi({
      getMe: signedOut,
      previewInvitation: () => Promise.reject(problem(404)),
    });
    renderAdmin('/accept-invitation#token=tok', api);
    expect(
      await screen.findByText(
        'The invitation was withdrawn, accepted already, or the link is incomplete.',
      ),
    ).toBeTruthy();
  });
});
