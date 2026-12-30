import { WEBHOOK_TOPICS } from '@sb/contracts';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { analystMe, fakeApi, IDS, me, problem, storeOfMe } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';
import type { AppInstallation, OwnApp } from './api.ts';
import { leaveFor } from './components/leave.ts';

vi.mock('./components/leave.ts', () => ({ leaveFor: vi.fn() }));

const APP = 'app_01h455vb4pex5vsknk084sn02q';
const INSTALLATION = 'apin_01h455vb4pex5vsknk084sn02q';
const SETTINGS = `/stores/${IDS.store}/settings/apps`;
const DEVELOP = `/organizations/${IDS.organization}/apps`;
const EMBED = 'https://loyalty.example.com/admin';
const CHALLENGE = 'c'.repeat(43);

const installation = (changes: Partial<AppInstallation> = {}): AppInstallation => ({
  id: INSTALLATION,
  appId: APP,
  kind: 'partner',
  name: 'Loyalty',
  developer: 'Example Ltd',
  websiteUrl: null,
  permissions: ['products:read', 'orders:read'],
  isEmbedded: true,
  canOpen: true,
  installedAt: '2026-12-01T10:00:00.000Z',
  lastUsedAt: null,
  ...changes,
});

const ownApp = (changes: Partial<OwnApp> = {}): OwnApp => ({
  id: APP,
  organizationId: IDS.organization,
  kind: 'custom',
  storeId: IDS.store,
  name: 'Loyalty',
  permissions: ['products:read'],
  redirectUrls: ['https://loyalty.example.com/callback'],
  embedUrl: null,
  events: null,
  secretHint: 'x7Qa',
  previousSecretExpiresAt: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  ...changes,
});

const authorizeUrl = (changes: Readonly<Record<string, string>> = {}) =>
  `/apps/authorize?${String(
    new URLSearchParams({
      response_type: 'code',
      client_id: APP,
      redirect_uri: 'https://loyalty.example.com/callback',
      code_challenge: CHALLENGE,
      code_challenge_method: 'S256',
      state: 'xyz',
      ...changes,
    }),
  )}`;

type Consent = Awaited<ReturnType<ReturnType<typeof fakeApi>['getAppConsent']>>;

const consent = (changes: Partial<Consent> = {}): Consent => ({
  app: { id: APP, kind: 'partner', name: 'Loyalty', developer: 'Example Ltd', websiteUrl: null },
  permissions: ['products:read', 'orders:read'],
  missing: [],
  installed: null,
  refusalUrl: 'https://loyalty.example.com/callback?error=access_denied',
  ...changes,
});

beforeEach(() => {
  vi.mocked(leaveFor).mockClear();
});

describe('installing an app (P8.3.1; ADR-027)', () => {
  it('shows what the app wants, and returns to it with the code', async () => {
    const back = 'https://loyalty.example.com/callback?code=sbc_x&state=xyz';
    const api = fakeApi({
      getAppConsent: () => Promise.resolve(consent()),
      authorizeApp: () => Promise.resolve({ redirectUrl: back }),
    });
    const { user } = renderAdmin(authorizeUrl(), api);
    const app = await screen.findByRole('region', { name: 'Loyalty' });

    expect(within(app).getByText('By Example Ltd')).toBeTruthy();
    expect(within(app).getByText('Products').closest('li')?.textContent).toBe('Products See');
    expect(within(app).getByText('You then go to loyalty.example.com.')).toBeTruthy();
    await user.click(within(app).getByRole('button', { name: 'Install' }));
    await waitFor(() => {
      expect(leaveFor).toHaveBeenCalledWith(back);
    });
    expect(api.authorizeApp.mock.lastCall?.[0]).toEqual({
      params: { storeId: IDS.store },
      body: {
        clientId: APP,
        redirectUri: 'https://loyalty.example.com/callback',
        codeChallenge: CHALLENGE,
        codeChallengeMethod: 'S256',
        scope: '',
        state: 'xyz',
      },
    });
  });

  it.each(['12345678901234567890', '1e5', '42', 'true', '{"a": 1}', '"quoted"'])(
    'gives the app its state %s back as it was',
    async (state) => {
      const api = fakeApi({ getAppConsent: () => Promise.resolve(consent()) });
      renderAdmin(authorizeUrl({ state }), api);
      await screen.findByRole('region', { name: 'Loyalty' });

      expect(api.getAppConsent.mock.lastCall?.[0].query.state).toBe(state);
    },
  );

  it('goes back when somebody refuses, and lets nobody give what they may not do', async () => {
    const api = fakeApi({
      getAppConsent: () => Promise.resolve(consent({ missing: ['orders:read'] })),
    });
    const { user } = renderAdmin(authorizeUrl(), api);
    const agree = await screen.findByRole<HTMLButtonElement>('button', { name: 'Install' });

    expect(agree.disabled).toBe(true);
    expect(screen.getByText('You cannot agree to this')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Do not allow' }));
    expect(leaveFor).toHaveBeenCalledWith(
      'https://loyalty.example.com/callback?error=access_denied',
    );
    expect(api.authorizeApp).not.toHaveBeenCalled();
  });

  it('sends nobody anywhere for a request that is not the app’s own', async () => {
    const api = fakeApi({ getAppConsent: () => Promise.reject(problem(404)) });
    renderAdmin(authorizeUrl({ redirect_uri: 'https://evil.example.com/' }), api);

    expect(await screen.findByText('This app cannot be installed here')).toBeTruthy();
    expect(screen.getByText(/We do not know this app/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Do not allow' })).toBeNull();
  });

  it('asks for the store when there are several', async () => {
    const second = storeOfMe({ id: 'store_01h455vb4pex5vsknk084sn0zz', name: 'Second' });
    const api = fakeApi({
      getMe: () => Promise.resolve(me({ stores: [storeOfMe(), second] })),
    });
    renderAdmin(authorizeUrl(), api);
    expect(await screen.findByRole('combobox', { name: 'Store' })).toBeTruthy();
    expect(api.getAppConsent).not.toHaveBeenCalled();
  });

  it('says so to somebody who may install nothing', async () => {
    renderAdmin(authorizeUrl(), fakeApi({ getMe: () => Promise.resolve(analystMe()) }));
    expect(await screen.findByText('You cannot install apps')).toBeTruthy();
  });

  it('refuses a link that asks for something else', async () => {
    renderAdmin(authorizeUrl({ response_type: 'token' }), fakeApi());

    expect(await screen.findByText('This link does not work')).toBeTruthy();
  });
});

describe('Settings → Apps (P8.3.2)', () => {
  it('uninstalls after asking', async () => {
    const api = fakeApi({
      listAppInstallations: () => Promise.resolve({ data: [installation()] }),
      uninstallApp: () => Promise.resolve(undefined),
    });
    const { user } = renderAdmin(SETTINGS, api);
    expect(await screen.findByRole('link', { name: 'Open Loyalty' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Uninstall Loyalty' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Uninstall Loyalty?' });
    await user.click(within(dialog).getByRole('button', { name: 'Uninstall' }));

    await waitFor(() => {
      expect(api.uninstallApp.mock.lastCall?.[0].params).toEqual({
        storeId: IDS.store,
        appInstallationId: INSTALLATION,
      });
    });
  });

  it('shows staff what is there, without what they may not do', async () => {
    const api = fakeApi({
      getMe: () => Promise.resolve(analystMe()),
      listAppInstallations: () => Promise.resolve({ data: [installation({ canOpen: false })] }),
    });
    renderAdmin(SETTINGS, api);

    expect(await screen.findByText('Loyalty')).toBeTruthy();
    expect(screen.getByText(/You can open this app once/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Open Loyalty' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Uninstall Loyalty' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Develop apps' })).toBeNull();
  });
});

describe('an app’s page in the admin (P8.3.3)', () => {
  async function open() {
    const token = { token: 'jwt', expiresAt: '2026-12-29T10:01:00.000Z', embedUrl: EMBED };
    const api = fakeApi({
      createAppSessionToken: () => Promise.resolve({ ...token, name: 'Loyalty' }),
    });
    const view = renderAdmin(`/stores/${IDS.store}/apps/${INSTALLATION}`, api);
    const frame = await screen.findByTitle<HTMLIFrameElement>('Loyalty');
    const page = frame.contentWindow;
    if (page === null) throw new Error('The frame has no window');
    const post = vi.spyOn(page, 'postMessage').mockImplementation(() => undefined);
    const say = (data: unknown, from: Partial<MessageEventInit> = {}) => {
      act(() => {
        fireEvent(
          window,
          new MessageEvent('message', {
            data,
            origin: 'https://loyalty.example.com',
            source: page,
            ...from,
          }),
        );
      });
    };
    return { ...view, api, frame, post, say };
  }

  it('greets the page and tells it who is there, at its own origin only', async () => {
    const { api, frame, post, say } = await open();
    expect(frame.getAttribute('sandbox')).not.toContain('allow-top-navigation');

    say({ sb: 1, type: 'ready' });
    expect(post).toHaveBeenLastCalledWith(
      { sb: 1, type: 'init', storeId: IDS.store, locale: 'en', direction: 'ltr' },
      'https://loyalty.example.com',
    );
    say({ sb: 1, type: 'session-token', id: '7' });
    await waitFor(() => {
      expect(post).toHaveBeenLastCalledWith(
        expect.objectContaining({ type: 'session-token', id: '7', token: 'jwt' }),
        'https://loyalty.example.com',
      );
    });
    api.createAppSessionToken.mockRejectedValue(problem(403));
    say({ sb: 1, type: 'session-token', id: '8' });
    await waitFor(() => {
      expect(post).toHaveBeenLastCalledWith(
        { sb: 1, type: 'refused', id: '8' },
        'https://loyalty.example.com',
      );
    });
  });

  it('hears nobody else, and nothing it does not know', async () => {
    const { api, post, say } = await open();
    const asked = api.createAppSessionToken.mock.calls.length;
    say({ sb: 1, type: 'session-token', id: '1' }, { origin: 'https://evil.example.com' });
    say({ sb: 1, type: 'session-token', id: '1' }, { source: window });
    say({ sb: 1, type: 'navigate', path: '//evil.example.com' });
    say({ sb: 2, type: 'ready' });
    say('ready');

    expect(post).not.toHaveBeenCalled();
    expect(api.createAppSessionToken.mock.calls.length).toBe(asked);
  });

  it('sets the title, shows messages under the app’s name, and moves within the store', async () => {
    const { router, say } = await open();
    say({ sb: 1, type: 'title', title: 'Points' });
    expect(await screen.findByRole('heading', { name: 'Points' })).toBeTruthy();
    say({ sb: 1, type: 'toast', tone: 'success', text: 'Points were added' });
    expect(await screen.findByText('Points were added')).toBeTruthy();
    say({ sb: 1, type: 'navigate', path: '/settings/apps' });
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(SETTINGS);
    });
  });
});

describe('the apps of an organization (P8.3.2, P8.3.4)', () => {
  const developing = (apps: OwnApp[], overrides: Parameters<typeof fakeApi>[0] = {}) =>
    fakeApi({
      listApps: () => Promise.resolve({ data: apps, page: { nextCursor: null, hasMore: false } }),
      getPartner: () => Promise.reject(problem(404)),
      ...overrides,
    });

  it('registers a custom app and shows its secret once', async () => {
    const api = developing([], {
      createApp: () => Promise.resolve({ app: ownApp(), clientSecret: 'sbs_secret' }),
    });
    const { user } = renderAdmin(DEVELOP, api);
    await user.click(await screen.findByRole('button', { name: 'Register app' }));
    const dialog = await screen.findByRole('dialog', { name: 'Register app' });
    const save = within(dialog).getByRole('button', { name: 'Register app' });
    await user.click(save);
    expect(await within(dialog).findByText('Enter at least one address.')).toBeTruthy();

    await user.type(within(dialog).getByLabelText('Name'), 'Loyalty');
    await user.type(
      within(dialog).getByLabelText('Redirect addresses'),
      'https://loyalty.example.com/callback',
    );
    const products = within(dialog).getByRole('group', { name: 'Products' });
    await user.click(within(products).getByRole('checkbox', { name: 'See' }));
    await user.type(
      within(dialog).getByLabelText('Address for events'),
      'https://loyalty.example.com/events',
    );
    // Only events whose data the app asks for.
    const events = within(dialog).getByRole('group', { name: 'Events' });
    const readable = WEBHOOK_TOPICS.filter(({ permission }) => permission === 'products:read');
    expect(within(events).getAllByRole('checkbox')).toHaveLength(readable.length);
    await user.click(save);

    expect(await screen.findByDisplayValue('sbs_secret')).toBeTruthy();
    expect(api.createApp.mock.lastCall?.[0].body).toEqual({
      name: 'Loyalty',
      storeId: IDS.store,
      permissions: ['products:read'],
      redirectUrls: ['https://loyalty.example.com/callback'],
      embedUrl: null,
      events: { url: 'https://loyalty.example.com/events', topics: [] },
    });
  });

  it('changes an app, renews its secret, and deletes it after asking', async () => {
    const api = developing([ownApp()], {
      updateApp: () => Promise.resolve(ownApp({ name: 'Points' })),
      rotateAppSecret: () => Promise.resolve({ app: ownApp(), clientSecret: 'sbs_new' }),
      deleteApp: () => Promise.resolve(undefined),
    });
    const { user } = renderAdmin(DEVELOP, api);
    await user.click(await screen.findByRole('button', { name: 'Edit Loyalty' }));
    const edit = await screen.findByRole('dialog', { name: 'Edit Loyalty' });
    expect(within(edit).queryByLabelText('Made for')).toBeNull();
    await user.type(within(edit).getByLabelText('Name'), ' 2');
    await user.click(within(edit).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(api.updateApp.mock.lastCall?.[0].body.name).toBe('Loyalty 2');
    });

    await user.click(await screen.findByRole('button', { name: 'New secret for Loyalty' }));
    const ask = await screen.findByRole('alertdialog');
    await user.click(within(ask).getByRole('button', { name: 'New secret' }));
    expect(await screen.findByDisplayValue('sbs_new')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Done' }));

    await user.click(await screen.findByRole('button', { name: 'Delete Loyalty' }));
    const sure = await screen.findByRole('alertdialog', { name: 'Delete Loyalty?' });
    await user.click(within(sure).getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(api.deleteApp).toHaveBeenCalledTimes(1);
    });
  });

  it('makes a partner of the organization, with development stores', async () => {
    const partner = {
      name: 'Example Ltd',
      contactEmail: 'apps@example.com',
      websiteUrl: null,
      createdAt: '2026-12-29T10:00:00.000Z',
    };
    const api = developing([], { updatePartner: () => Promise.resolve(partner) });
    const { user } = renderAdmin(DEVELOP, api);
    await user.click(await screen.findByRole('button', { name: 'Become a partner' }));
    const dialog = await screen.findByRole('dialog', { name: 'Become a partner' });
    await user.type(within(dialog).getByLabelText('Name'), 'Example Ltd');
    await user.type(within(dialog).getByLabelText('Contact email'), 'apps@example.com');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    const link = await screen.findByRole('link', { name: 'Create development store' });
    await user.click(link);
    expect(await screen.findByRole('heading', { name: 'Create a development store' })).toBeTruthy();
  });

  it('shows a partner what the review says of their themes', async () => {
    const submission = {
      id: 'tsub_01h455vb4pex5vsknk084sn02q',
      slug: 'aurora',
      name: 'Aurora',
      version: '1.0.0',
      status: 'returned' as const,
      note: 'src/header.tsx: the menu needs a name.',
      submittedAt: '2026-12-29T10:00:00.000Z',
      decidedAt: '2026-12-30T10:00:00.000Z',
    };
    const api = developing([], {
      getPartner: () =>
        Promise.resolve({
          name: 'Example Ltd',
          contactEmail: 'apps@example.com',
          websiteUrl: null,
          createdAt: '2026-12-29T10:00:00.000Z',
        }),
      listThemeSubmissions: () => Promise.resolve({ data: [submission] }),
    });
    renderAdmin(DEVELOP, api);
    const themes = await screen.findByRole('list', { name: 'Themes under review' });

    expect(within(themes).getByText('Aurora 1.0.0')).toBeTruthy();
    expect(within(themes).getByText('Needs changes')).toBeTruthy();
    expect(within(themes).getByText(submission.note)).toBeTruthy();
  });

  it('tells a partner without a confirmed email address what to do', async () => {
    const api = developing([], {
      updatePartner: () => Promise.reject(problem(403, { meta: { reason: 'email_not_verified' } })),
    });
    const { user } = renderAdmin(DEVELOP, api);
    await user.click(await screen.findByRole('button', { name: 'Become a partner' }));
    const dialog = await screen.findByRole('dialog', { name: 'Become a partner' });
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(await within(dialog).findByText(/Confirm your email address first/)).toBeTruthy();
  });

  it('is for owners and admins', async () => {
    const api = developing([], { getMe: () => Promise.resolve(analystMe()) });
    renderAdmin(DEVELOP, api);

    expect(await screen.findByText('You cannot manage these apps')).toBeTruthy();
    expect(api.listApps).not.toHaveBeenCalled();
  });
});
