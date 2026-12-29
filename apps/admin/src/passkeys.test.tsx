import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeApi, IDS, me, problem, signedIn } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';
import type { Answer } from './api.ts';

const signedOut = () => Promise.reject(problem(401));

const CHALLENGE = { challenge: 'Y2hhbGxlbmdl' };

/** A browser with passkeys (WebAuthn level 3), whose answers the tests choose. */
class FakeCredential {
  static parseCreationOptionsFromJSON = (options: unknown) => options;
  static parseRequestOptionsFromJSON = (options: unknown) => options;
  readonly #answer: object;

  constructor(answer: object) {
    this.#answer = answer;
  }

  toJSON(): object {
    return this.#answer;
  }
}

const credentials = { create: vi.fn(), get: vi.fn() };

beforeEach(() => {
  credentials.create.mockResolvedValue(new FakeCredential({ id: 'made' }));
  credentials.get.mockResolvedValue(new FakeCredential({ id: 'proven' }));
  vi.stubGlobal('PublicKeyCredential', FakeCredential);
  Object.defineProperty(navigator, 'credentials', { configurable: true, value: credentials });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  Reflect.deleteProperty(navigator, 'credentials');
});

const PASSKEY = {
  id: 'pky_01h455vb4pex5vsknk084sn02q',
  name: 'Work laptop',
  isSynced: true,
  createdAt: '2026-12-20T10:00:00.000Z',
  lastUsedAt: null,
} satisfies Answer<'addPasskey'>;

const security = (passkeys: Answer<'getAccountSecurity'>['passkeys']) =>
  Promise.resolve({
    mfa: { enabledAt: null, recoveryCodesLeft: 0 },
    externalAccounts: [],
    passkeys,
  });

const EMPTY = { data: [], page: { nextCursor: null, hasMore: false } };

const account = (overrides: Parameters<typeof fakeApi>[0] = {}) =>
  fakeApi({
    getAccountSecurity: () => security([]),
    listSessions: () => Promise.resolve(EMPTY),
    listSignIns: () => Promise.resolve(EMPTY),
    startPasskey: () => Promise.resolve({ options: CHALLENGE }),
    startPasskeySignIn: () => Promise.resolve({ options: CHALLENGE }),
    ...overrides,
  });

describe('signing in with a passkey (IDN-011; P8.7.2)', () => {
  it('opens the admin without a password', async () => {
    let isIn = false;
    const api = account({
      getMe: () => (isIn ? Promise.resolve(me()) : signedOut()),
      signInWithPasskey: () => {
        isIn = true;
        return Promise.resolve(signedIn());
      },
    });
    const { user, router } = renderAdmin(
      `/sign-in?redirect=${encodeURIComponent(`/stores/${IDS.store}/orders`)}`,
      api,
    );
    await user.click(await screen.findByRole('button', { name: 'Sign in with a passkey' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/stores/${IDS.store}/orders`);
    });
    expect(credentials.get).toHaveBeenCalledWith({ publicKey: CHALLENGE });
    expect(api.signInWithPasskey).toHaveBeenCalledWith({ body: { id: 'proven' } });
  });

  it('says when the passkey opens nothing, and nothing when the person closes the window', async () => {
    const api = account({
      getMe: signedOut,
      signInWithPasskey: () => Promise.reject(problem(401)),
    });
    const { user } = renderAdmin('/sign-in', api);
    const button = await screen.findByRole('button', { name: 'Sign in with a passkey' });
    credentials.get.mockRejectedValueOnce(new DOMException('closed', 'NotAllowedError'));
    await user.click(button);
    await waitFor(() => {
      expect(credentials.get).toHaveBeenCalledTimes(1);
    });
    expect(api.signInWithPasskey).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();

    await user.click(button);
    expect(await screen.findByText(/This passkey does not open an account here/)).toBeTruthy();
  });

  it('is not offered where the browser has none', async () => {
    vi.stubGlobal('PublicKeyCredential', undefined);
    renderAdmin('/sign-in', account({ getMe: signedOut }));
    expect(await screen.findByLabelText('Password')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Sign in with a passkey' })).toBeNull();
  });
});

describe('the passkeys of an account', () => {
  it('are added with a name, and removed', async () => {
    let passkeys: (typeof PASSKEY)[] = [];
    const api = account({
      getAccountSecurity: () => security(passkeys),
      addPasskey: () => {
        passkeys = [PASSKEY];
        return Promise.resolve(PASSKEY);
      },
      removePasskey: () => {
        passkeys = [];
        return Promise.resolve(undefined);
      },
    });
    const { user } = renderAdmin('/account/security', api);
    await user.click(await screen.findByRole('button', { name: 'Add a passkey' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a passkey' });
    await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
    expect(await within(dialog).findByText('Enter a name.')).toBeTruthy();
    await user.type(within(dialog).getByLabelText('Name'), 'Work laptop');

    credentials.create.mockRejectedValueOnce(new DOMException('known', 'InvalidStateError'));
    await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
    expect(await within(dialog).findByText(/already has a passkey for your account/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('The passkey was added')).toBeTruthy();
    expect(api.addPasskey).toHaveBeenCalledWith({
      body: { name: 'Work laptop', passkey: { id: 'made' } },
    });

    await user.click(await screen.findByRole('button', { name: 'Remove the passkey Work laptop' }));
    expect(await screen.findByText('The passkey was removed')).toBeTruthy();
    expect(screen.queryByText('Work laptop')).toBeNull();
  });

  it('confirm who one is before something protected', async () => {
    let proven = false;
    const api = account({
      getAccountSecurity: () => security([PASSKEY]),
      removePasskey: () =>
        proven
          ? Promise.resolve(undefined)
          : Promise.reject(
              problem(403, { code: 'reauthentication_required', meta: { method: 'password' } }),
            ),
      reauthenticate: () => {
        proven = true;
        return Promise.resolve(undefined);
      },
    });
    const { user } = renderAdmin('/account/security', api);
    await user.click(await screen.findByRole('button', { name: 'Remove the passkey Work laptop' }));
    const question = await screen.findByRole('dialog', { name: 'Confirm it is you' });
    await user.click(within(question).getByRole('button', { name: 'Use a passkey instead' }));
    expect(await screen.findByText('The passkey was removed')).toBeTruthy();
    expect(api.reauthenticate).toHaveBeenCalledWith({ body: { passkey: { id: 'proven' } } });
  });
});
