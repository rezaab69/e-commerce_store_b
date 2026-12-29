import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { fakeApi, IDS, me, problem, signedIn, STORE, storeOfMe } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';
import type { Answer } from './api.ts';

const signedOut = () => Promise.reject(problem(401));
const CODES = ['aaaa-1111', 'bbbb-2222'];
const EXTERNAL_ID = 'xac_01h455vb4pex5vsknk084sn02q';

const wrong = (path: 'password' | 'code') =>
  problem(422, { errors: [{ path, code: 'incorrect', message: 'x' }] });

const askFor = (method: 'password' | 'code') =>
  problem(403, { code: 'reauthentication_required', meta: { method } });

function security(changes: Partial<Answer<'getAccountSecurity'>> = {}) {
  return Promise.resolve({
    mfa: { enabledAt: null, recoveryCodesLeft: 0 },
    externalAccounts: [],
    passkeys: [],
    ...changes,
  });
}

const SESSIONS: Answer<'listSessions'> = {
  data: [
    {
      id: 'ses_01h455vb4pex5vsknk084sn02q',
      current: true,
      ip: '192.0.2.1',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0',
      createdAt: '2026-12-20T10:00:00.000Z',
      lastSeenAt: '2026-12-26T10:00:00.000Z',
      expiresAt: '2027-01-20T10:00:00.000Z',
    },
    {
      id: 'ses_01h455vb4pex5vsknk084sn03q',
      current: false,
      ip: null,
      userAgent: null,
      createdAt: '2026-12-20T10:00:00.000Z',
      lastSeenAt: '2026-12-25T10:00:00.000Z',
      expiresAt: '2027-01-20T10:00:00.000Z',
    },
  ],
  page: { nextCursor: null, hasMore: false },
};

const SIGN_INS: Answer<'listSignIns'> = {
  data: [
    {
      id: 'sin_01h455vb4pex5vsknk084sn02q',
      outcome: 'wrong_password',
      method: 'password',
      ip: '192.0.2.7',
      userAgent: null,
      occurredAt: '2026-12-24T10:00:00.000Z',
    },
  ],
  page: { nextCursor: null, hasMore: false },
};

const account = (overrides: Parameters<typeof fakeApi>[0] = {}) =>
  fakeApi({
    getAccountSecurity: () => security(),
    listSessions: () => Promise.resolve(SESSIONS),
    listSignIns: () => Promise.resolve(SIGN_INS),
    ...overrides,
  });

afterEach(() => {
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe('signing in with a second factor (P7.5.1)', () => {
  it('asks for the code after the right password, and goes on where the user was going', async () => {
    let isIn = false;
    const api = fakeApi({
      getMe: () => (isIn ? Promise.resolve(me()) : signedOut()),
      signIn: () => Promise.reject(problem(401, { code: 'mfa_required' })),
      completeSignIn: ({ body }) => {
        if (body.code !== '123456') return Promise.reject(wrong('code'));
        isIn = true;
        return Promise.resolve(signedIn());
      },
    });
    const { user, router } = renderAdmin(
      `/sign-in?redirect=${encodeURIComponent(`/stores/${IDS.store}/orders`)}`,
      api,
    );
    await user.type(await screen.findByLabelText('Email'), 'ada@example.com');
    await user.type(screen.getByLabelText('Password'), 'right');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    await screen.findByRole('heading', { name: 'Enter your code' });
    await user.type(screen.getByLabelText('Code'), '000000');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText(/This code is wrong or was already used/)).toBeTruthy();

    await user.clear(screen.getByLabelText('Code'));
    await user.type(screen.getByLabelText('Code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/stores/${IDS.store}/orders`);
    });
  });

  it('starts again when the time for the code is over', async () => {
    const api = fakeApi({
      getMe: signedOut,
      signIn: () => Promise.reject(problem(401, { code: 'mfa_required' })),
      completeSignIn: signedOut,
    });
    const { user } = renderAdmin('/sign-in', api);
    await user.type(await screen.findByLabelText('Email'), 'ada@example.com');
    await user.type(screen.getByLabelText('Password'), 'right');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await user.type(await screen.findByLabelText('Code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText(/The time to enter the code is over/)).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('Password').value).toBe('');
  });
});

describe('signing in with an external provider (P7.5.3)', () => {
  it('is offered only where there is one, and sends the browser there', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', {
      href: window.location.href,
      origin: window.location.origin,
      assign,
    });
    const api = fakeApi({
      getMe: signedOut,
      getExternalSignIn: () => Promise.resolve({ provider: { name: 'Acme ID' } }),
      startExternalSignIn: () => Promise.resolve({ redirectUrl: 'https://id.example/authorize' }),
    });
    const { user } = renderAdmin('/sign-in', api);
    await user.click(await screen.findByRole('button', { name: 'Continue with Acme ID' }));
    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith('https://id.example/authorize');
    });
  });

  it('finishes with what the provider sent back, once', async () => {
    let isIn = false;
    const api = fakeApi({
      getMe: () => (isIn ? Promise.resolve(me()) : signedOut()),
      completeExternalSignIn: () => {
        isIn = true;
        return Promise.resolve(signedIn());
      },
    });
    const { router } = renderAdmin('/sign-in/external?code=123&state=abc', api);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/stores/${IDS.store}`);
    });
    expect(api.completeExternalSignIn).toHaveBeenCalledTimes(1);
    expect(api.completeExternalSignIn).toHaveBeenCalledWith({
      body: { code: '123', state: 'abc' },
    });
  });

  it('asks for the second factor as well', async () => {
    const api = fakeApi({
      getMe: signedOut,
      completeExternalSignIn: () => Promise.reject(problem(401, { code: 'mfa_required' })),
    });
    renderAdmin('/sign-in/external?code=c&state=s', api);
    expect(await screen.findByRole('heading', { name: 'Enter your code' })).toBeTruthy();
  });

  it.each([
    ['?error=access_denied', undefined, /was stopped before it was finished/],
    ['?code=c&state=s', wrong('code'), /has expired or was already used/],
    [
      '?code=c&state=s',
      problem(403, { meta: { reason: 'email_not_verified' } }),
      /is not verified there/,
    ],
  ])('says why it did not work: %s', async (search, error, text) => {
    const api = fakeApi({
      getMe: signedOut,
      completeExternalSignIn: () => Promise.reject(error ?? new Error('not expected')),
    });
    renderAdmin(`/sign-in/external${search}`, api);
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to sign in' })).toBeTruthy();
  });
});

describe('confirming who it is (P7.5.1)', () => {
  const closing = (method: 'password' | 'code') => {
    let isProven = false;
    return fakeApi({
      reauthenticate: ({ body }) => {
        if (body.password !== 'right' && body.code !== '123456') {
          return Promise.reject(wrong(method));
        }
        isProven = true;
        return Promise.resolve(undefined);
      },
      closeStore: () =>
        isProven ? Promise.resolve({ ...STORE, status: 'closed' }) : Promise.reject(askFor(method)),
    });
  };
  const close = async (api: ReturnType<typeof fakeApi>) => {
    const { user } = renderAdmin(`/stores/${IDS.store}/settings/general`, api);
    await user.click(await screen.findByRole('button', { name: 'Close the store' }));
    const dialog = await screen.findByRole('alertdialog').catch(() => screen.getByRole('dialog'));
    await user.type(within(dialog).getByRole('textbox'), 'northwind');
    await user.click(within(dialog).getByRole('button', { name: 'Close the store' }));
    const question = await screen.findByRole('dialog', { name: 'Confirm it is you' });
    return { user, question };
  };

  it('asks for the password, then does what was asked for', async () => {
    const api = closing('password');
    const { user, question } = await close(api);
    await user.type(within(question).getByLabelText('Password'), 'wrong');
    await user.click(within(question).getByRole('button', { name: 'Confirm' }));
    expect(await within(question).findByText('This password is incorrect.')).toBeTruthy();
    expect(api.closeStore).toHaveBeenCalledTimes(1);

    await user.clear(within(question).getByLabelText('Password'));
    await user.type(within(question).getByLabelText('Password'), 'right');
    await user.click(within(question).getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByText('Your store is closed')).toBeTruthy();
    expect(api.closeStore).toHaveBeenCalledTimes(2);
  });

  it('asks for the code of an account that has a second factor', async () => {
    const { user, question } = await close(closing('code'));
    await user.type(within(question).getByLabelText('Code'), '123456');
    await user.click(within(question).getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByText('Your store is closed')).toBeTruthy();
  });

  it('does nothing when the person gives up', async () => {
    const api = closing('password');
    const { user, question } = await close(api);
    await user.click(within(question).getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText(/You did not confirm that it is you/)).toBeTruthy();
    expect(api.closeStore).toHaveBeenCalledTimes(1);
  });
});

describe('account security (P7.5.1, P7.5.4)', () => {
  it('sets up an app with its first code, and shows the recovery codes once', async () => {
    let enabledAt: string | null = null;
    const api = account({
      getAccountSecurity: () =>
        security({ mfa: { enabledAt, recoveryCodesLeft: enabledAt === null ? 0 : 10 } }),
      enrollMfa: () =>
        Promise.resolve({ secret: 'ABCDEFGH', uri: 'otpauth://totp/x?secret=ABCDEFGH' }),
      confirmMfa: () => {
        enabledAt = '2026-12-26T10:00:00.000Z';
        return Promise.resolve({ recoveryCodes: CODES });
      },
    });
    const { user } = renderAdmin('/account/security', api);
    await user.click(await screen.findByRole('button', { name: 'Set up' }));
    expect(await screen.findByRole('img', { name: /QR code/ })).toBeTruthy();
    expect(screen.getByText('ABCD EFGH')).toBeTruthy();
    await user.type(screen.getByLabelText('Code from the app'), '123456');
    await user.click(screen.getByRole('button', { name: 'Turn on' }));

    const codes = await screen.findByRole('dialog', { name: 'Keep these recovery codes' });
    for (const code of CODES) expect(within(codes).getByText(code)).toBeTruthy();
    await user.click(within(codes).getByRole('button', { name: 'I have stored them' }));
    expect(await screen.findByText(/On since December 26, 2026/)).toBeTruthy();
    expect(screen.queryByText(CODES[0] ?? '')).toBeNull();
  });

  it('warns when few recovery codes are left, and turns the app off', async () => {
    const api = account({
      getAccountSecurity: () =>
        security({ mfa: { enabledAt: '2026-12-01T10:00:00.000Z', recoveryCodesLeft: 1 } }),
      disableMfa: () => Promise.resolve(undefined),
    });
    const { user } = renderAdmin('/account/security', api);
    expect(await screen.findByText('1 recovery code left')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Turn off' }));
    const dialog = await screen.findByText('Turn off two-step sign-in?');
    expect(dialog).toBeTruthy();
    await user.click(screen.getAllByRole('button', { name: 'Turn off' }).at(-1)!);
    await waitFor(() => {
      expect(api.disableMfa).toHaveBeenCalledTimes(1);
    });
  });

  it('ends one session, or every other one', async () => {
    const api = account({
      revokeSession: () => Promise.resolve(undefined),
      revokeOtherSessions: () => Promise.resolve(undefined),
    });
    const { user } = renderAdmin('/account/security', api);
    expect(await screen.findByText('Firefox on Windows')).toBeTruthy();
    expect(await screen.findByText('Wrong password')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /^Sign out ?Unknown browser$/ }));
    await waitFor(() => {
      expect(api.revokeSession).toHaveBeenCalledWith({
        params: { sessionId: SESSIONS.data[1]?.id },
      });
    });
    await user.click(screen.getByRole('button', { name: 'Sign out everywhere else' }));
    await waitFor(() => {
      expect(api.revokeOtherSessions).toHaveBeenCalledTimes(1);
    });
  });

  it('unlinks an external account', async () => {
    const api = account({
      getAccountSecurity: () =>
        security({
          externalAccounts: [
            { id: EXTERNAL_ID, email: 'ada@acme.example', createdAt: '2026-12-01T10:00:00.000Z' },
          ],
        }),
      getExternalSignIn: () => Promise.resolve({ provider: { name: 'Acme ID' } }),
      removeExternalAccount: () => Promise.resolve(undefined),
    });
    const { user } = renderAdmin('/account/security', api);
    await user.click(await screen.findByRole('button', { name: 'Unlink' }));
    await waitFor(() => {
      expect(api.removeExternalAccount).toHaveBeenCalledWith({
        params: { externalAccountId: EXTERNAL_ID },
      });
    });
  });
});

describe('an organization that requires a second factor (P7.5.2)', () => {
  it('shows nothing of its store before one is set up', async () => {
    const api = fakeApi({
      getMe: () => Promise.resolve(me({ stores: [storeOfMe({ needsMfa: true })] })),
    });
    renderAdmin(`/stores/${IDS.store}/orders`, api);
    expect(await screen.findByRole('link', { name: 'Set it up' })).toBeTruthy();
    expect(api.listOrders).not.toHaveBeenCalled();
  });

  it('is asked for only by someone who has one', async () => {
    renderAdmin(`/stores/${IDS.store}/settings/staff`);
    expect(await screen.findByRole('link', { name: 'set it up for yourself' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Require it from everyone' })).toBeNull();
  });

  it('is turned on for everyone', async () => {
    const api = fakeApi({
      getMe: () => Promise.resolve(me({ user: { ...me().user, hasMfa: true } })),
      updateOrganization: () =>
        Promise.resolve({
          id: IDS.organization,
          name: 'Northwind',
          billingEmail: 'ada@example.com',
          countryCode: null,
          status: 'active',
          mfaRequired: true,
          role: 'owner',
          createdAt: '2026-12-01T10:00:00.000Z',
        }),
    });
    const { user } = renderAdmin(`/stores/${IDS.store}/settings/staff`, api);
    await user.click(await screen.findByRole('button', { name: 'Require it from everyone' }));
    await waitFor(() => {
      expect(api.updateOrganization).toHaveBeenCalledWith({
        params: { orgId: IDS.organization },
        body: { mfaRequired: true },
      });
    });
  });
});
