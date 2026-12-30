// The console's pages (P7.4.2 to P7.4.7).
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  APP_REVIEW_DETAIL,
  fakeApi,
  IDS,
  problem,
  REPORT,
  REVIEW_DETAIL,
  session,
  STORE,
} from '../test/fake-api.ts';
import { renderConsole } from '../test/render.tsx';
import type { PlatformRole } from './api.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

const as = (role: PlatformRole) => () => Promise.resolve(session(role));
const reason = 'Asked for by the merchant';

type User = ReturnType<typeof renderConsole>['user'];

/** Opens an action's dialog, fills it in and does it. */
async function act(
  user: User,
  label: string,
  fields: Readonly<Record<string, string>> = {},
): Promise<void> {
  await user.click(await screen.findByRole('button', { name: label }));
  const dialog = await screen.findByRole('dialog');
  for (const [name, value] of Object.entries(fields)) {
    const field = within(dialog).getByLabelText(name);
    await user.clear(field);
    await user.click(field);
    await user.paste(value);
  }
  await user.click(within(dialog).getByRole('button', { name: label }));
}

const closed = () =>
  waitFor(() => {
    expect(screen.queryByRole('dialog')).toBeNull();
  });

describe('what a role sees', () => {
  it.each([
    [
      'support',
      ['Figures', 'Stores', 'Organizations', 'Users', 'Visits', 'Waitlist', 'Announcements'],
    ],
    ['finance', ['Figures', 'Stores', 'Organizations', 'Users', 'Plans']],
    [
      'trust_safety',
      [
        'Figures',
        'Stores',
        'Organizations',
        'Users',
        'Abuse reports',
        'App reviews',
        'Theme reviews',
      ],
    ],
  ] as const)('%s', async (role, pages) => {
    renderConsole('/', fakeApi({ getConsoleSession: as(role) }));
    const navigation = await screen.findByRole('navigation', { name: 'Pages' });
    expect(
      within(navigation)
        .getAllByRole('link')
        .map(({ textContent }) => textContent),
    ).toEqual([...pages]);
  });

  it.each([
    ['support', ['Visit the admin', 'Enter a report']],
    ['finance', ['Extend the trial', 'Make an exception', 'Remove']],
    ['trust_safety', ['Enter a report', 'Suspend']],
    [
      'admin',
      [
        'Visit the admin',
        'Enter a report',
        'Suspend',
        'Close',
        'Extend the trial',
        'Make an exception',
        'Remove',
      ],
    ],
  ] as const)('%s, of what can be done to a store', async (role, actions) => {
    renderConsole(`/stores/${IDS.store}`, fakeApi({ getConsoleSession: as(role) }));
    await screen.findByRole('heading', { name: 'Northwind Lamps' });
    const main = within(screen.getByRole('main'));
    expect(main.getAllByRole('button').map(({ textContent }) => textContent)).toEqual([...actions]);
  });
});

describe('looking up (PLT-001)', () => {
  it('searches stores when the search is sent, and opens one', async () => {
    const { api, router, user } = renderConsole('/stores');
    await user.type(await screen.findByRole('searchbox'), 'lamps');
    expect(api.listConsoleStores).toHaveBeenCalledTimes(1);
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(api.listConsoleStores.mock.lastCall?.[0]).toEqual({ query: { q: 'lamps' } });
    });
    await user.click(await screen.findByRole('link', { name: 'Northwind Lamps' }));
    await screen.findByText('Asia/Tehran');
    expect(router.state.location.pathname).toBe(`/stores/${IDS.store}`);
    // What it uses, beside what it may.
    expect(screen.getByRole('row', { name: /products.max 100 42/ })).toBeTruthy();
    expect(screen.getByRole('row', { name: /staff.max 5 A pilot/ })).toBeTruthy();
  });

  it('shows an organization, and somebody of it', async () => {
    const { user } = renderConsole('/organizations');
    await user.click(await screen.findByRole('link', { name: 'Northwind' }));
    await screen.findByText('bills@example.com');
    expect(screen.getByText('IRR 700.00')).toBeTruthy();
    await user.click(screen.getByRole('link', { name: 'ada@example.com' }));
    await screen.findByRole('button', { name: 'Take off the second factor' });
    expect(screen.getByText('Open sessions')).toBeTruthy();
  });

  it('finds users, and shows what does not exist as such', async () => {
    renderConsole('/users?q=ada');
    await screen.findByRole('link', { name: 'ada@example.com' });
    renderConsole(
      `/stores/${IDS.store}`,
      fakeApi({ getConsoleStore: () => Promise.reject(problem(404)) }),
    );
    await screen.findByRole('heading', { name: 'There is nothing here' });
  });
});

describe('actions with their reasons (PLT-003, PLT-004)', () => {
  it('suspends a store only with a reason', async () => {
    const { api, user } = renderConsole(`/stores/${IDS.store}`);
    await act(user, 'Suspend');
    await screen.findByText('Fill this in.');
    expect(api.suspendConsoleStore).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText('Reason'), reason);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Suspend' }));
    await closed();
    expect(api.suspendConsoleStore.mock.lastCall?.[0]).toEqual({
      params: { storeId: IDS.store },
      body: { reason },
    });
    // What the page shows is asked for again.
    expect(api.getConsoleStore).toHaveBeenCalledTimes(2);
  });

  it('reinstates one that the platform suspended, and says why it could not', async () => {
    const { user } = renderConsole(
      `/stores/${IDS.store}`,
      fakeApi({
        getConsoleStore: () =>
          Promise.resolve({ ...STORE, status: 'suspended', suspendedBy: 'platform' }),
        reinstateConsoleStore: () => Promise.reject(problem(409, 'The store is not suspended.')),
      }),
    );
    await act(user, 'Reinstate', { Reason: reason });
    expect((await screen.findByRole('alert')).textContent).toContain('The store is not suspended.');
    expect(screen.queryByRole('button', { name: 'Suspend' })).toBeNull();
  });

  it('extends a trial, and closes the store', async () => {
    const { api, user } = renderConsole(`/stores/${IDS.store}`);
    await act(user, 'Extend the trial', { 'Days, at most 90': '10', Reason: reason });
    await closed();
    expect(api.extendTrial.mock.lastCall?.[0].body).toEqual({ days: 10, reason });
    await act(user, 'Remove', { Reason: reason });
    await closed();
    expect(api.removeEntitlementOverride.mock.lastCall?.[0]).toEqual({
      params: { storeId: IDS.store, key: 'staff.max' },
      body: { reason },
    });
  });

  it('makes an exception to a plan, in the words staff write', async () => {
    const { api, user } = renderConsole(`/stores/${IDS.store}`);
    await act(user, 'Make an exception', { Value: 'many', Reason: reason });
    await screen.findByText('This is not a valid value.');
    const dialog = within(screen.getByRole('dialog'));
    await user.clear(dialog.getByLabelText('Value'));
    await user.type(dialog.getByLabelText('Value'), 'unlimited');
    await user.click(dialog.getByRole('button', { name: 'Make an exception' }));
    await closed();
    expect(api.setEntitlementOverride.mock.lastCall?.[0]).toEqual({
      params: { storeId: IDS.store, key: 'products.max' },
      body: { value: null, expiresAt: null, reason },
    });
  });

  it('grants credit in the currency’s own units, the same request until it worked', async () => {
    let failed = false;
    const { api, user } = renderConsole(
      `/organizations/${IDS.organization}`,
      fakeApi({
        grantCredit: () => {
          if (failed) return Promise.resolve(undefined);
          failed = true;
          return Promise.reject(problem(500));
        },
      }),
    );
    await act(user, 'Grant credit', { Amount: '1,250,000', Reason: reason });
    await screen.findByRole('alert');
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Grant credit' }),
    );
    await closed();
    const [first, second] = api.grantCredit.mock.calls.map(([request]) => request.body);
    expect(first).toMatchObject({ amount: 125_000_000, currency: 'IRR', reason });
    expect(second).toEqual(first);
  });

  it('takes the second factor off an account', async () => {
    const { api, user } = renderConsole(`/users/${IDS.user}`);
    await act(user, 'Take off the second factor', { Reason: reason });
    await closed();
    expect(api.resetUserMfa.mock.lastCall?.[0]).toEqual({
      params: { userId: IDS.user },
      body: { reason },
    });
  });
});

describe('visits (PLT-002)', () => {
  it('opens the merchants’ admin in a tab of its own', async () => {
    const open = vi.fn();
    vi.stubGlobal('open', open);
    const { api, user } = renderConsole(
      `/stores/${IDS.store}`,
      fakeApi({ getConsoleSession: as('support') }),
    );
    await act(user, 'Visit the admin', { Reason: reason });
    await closed();
    expect(api.startImpersonation.mock.lastCall?.[0]).toEqual({
      body: { storeId: IDS.store, reason, minutes: 30, elevated: false },
    });
    expect(open).toHaveBeenCalledWith(
      'https://admin.example.com/support#code',
      '_blank',
      'noopener,noreferrer',
    );
  });

  it('lets only an administrator ask to change things, and ends a visit', async () => {
    const { user } = renderConsole(`/stores/${IDS.store}`);
    await user.click(await screen.findByRole('button', { name: 'Visit the admin' }));
    await screen.findByRole('checkbox', { name: 'I may change things' });
    await user.keyboard('{Escape}');
    const { api } = renderConsole('/visits');
    await user.click(await screen.findByRole('button', { name: 'End' }));
    expect(api.endImpersonation.mock.lastCall?.[0]).toEqual({
      params: { impersonationId: IDS.visit },
    });
  });
});

describe('app reviews (P8.5.2)', () => {
  it('shows what is new beside the listing, and accepts an app with a note', async () => {
    const { api, user } = renderConsole(
      '/app-reviews',
      fakeApi({ getConsoleSession: as('trust_safety') }),
    );
    await user.click(await screen.findByRole('link', { name: 'Loyalty' }));
    const added = await screen.findByText('Not in the listing now');
    expect(added.nextElementSibling?.textContent).toBe('orders:read');
    expect(screen.getByRole('heading', { name: 'In the listing now' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Take it' }));
    expect(api.takeAppReview).toHaveBeenCalledOnce();
    await act(user, 'Decide', { 'Note for the partner': 'Say what it costs.' });
    await closed();
    expect(api.decideAppReview.mock.lastCall?.[0]).toEqual({
      params: { submissionId: IDS.appSubmission },
      body: { outcome: 'returned', note: 'Say what it costs.' },
    });
  });

  it('takes a listing down, and leaves the app to the stores that have it', async () => {
    const { api, user } = renderConsole(
      `/app-reviews/${IDS.appSubmission}`,
      fakeApi({
        getConsoleSession: as('trust_safety'),
        getAppReview: () =>
          Promise.resolve({ ...APP_REVIEW_DETAIL, status: 'accepted', listed: null }),
      }),
    );
    await screen.findByRole('button', { name: 'Take it down' });
    expect(screen.queryByRole('button', { name: 'Decide' })).toBeNull();
    await act(user, 'Take it down', { 'Note for the partner': 'The page is gone.' });
    await closed();
    expect(api.takeDownApp.mock.lastCall?.[0]).toEqual({
      params: { submissionId: IDS.appSubmission },
      body: { note: 'The page is gone.', stop: false },
    });
  });
});

describe('theme reviews (P8.4.4)', () => {
  it('reads what changed first, and sends a theme back with a note', async () => {
    const { api, user } = renderConsole(
      '/theme-reviews',
      fakeApi({ getConsoleSession: as('trust_safety') }),
    );
    await user.click(await screen.findByRole('link', { name: 'Aurora' }));
    const paths = await screen.findAllByText(/^src\/[ab]\.ts$/);
    expect(paths.map(({ textContent }) => textContent)).toEqual(['src/b.ts', 'src/a.ts']);
    expect(screen.getByText('Gone since the last version: src/old.ts')).toBeTruthy();

    await act(user, 'Decide', { 'Note for the partner': 'src/b.ts: name the button.' });
    await closed();
    expect(api.decideThemeReview.mock.lastCall?.[0]).toEqual({
      params: { submissionId: IDS.themeSubmission },
      body: { outcome: 'returned', note: 'src/b.ts: name the button.' },
    });
  });

  it('gives the source as the file that the import reads', async () => {
    let saved: Blob | undefined;
    vi.stubGlobal(
      'URL',
      Object.assign(URL, {
        createObjectURL: (blob: Blob) => {
          saved = blob;
          return 'blob:theme';
        },
        revokeObjectURL: vi.fn(),
      }),
    );
    const { user } = renderConsole(`/theme-reviews/${IDS.themeSubmission}`);
    await user.click(await screen.findByRole('button', { name: 'Download the source' }));

    expect(JSON.parse((await saved?.text()) ?? '')).toEqual({
      format: 1,
      files: { 'src/a.ts': 'export const a = 1;', 'src/b.ts': 'export const b = 2;' },
    });
  });

  it('only shows one that is decided', async () => {
    renderConsole(
      `/theme-reviews/${IDS.themeSubmission}`,
      fakeApi({
        getThemeReview: () =>
          Promise.resolve({ ...REVIEW_DETAIL, status: 'accepted', note: 'Well done.' }),
      }),
    );
    expect(await screen.findByText('Well done.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Decide' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Take it' })).toBeNull();
  });
});

describe('abuse reports (P7.4.5)', () => {
  it('lists, opens and decides one; only an administrator closes the store', async () => {
    const { api, user } = renderConsole(
      '/abuse-reports',
      fakeApi({ getConsoleSession: as('trust_safety') }),
    );
    await user.click(await screen.findByRole('link', { name: 'counterfeit' }));
    // The address reported is no link: nobody opens it by mistake.
    const take = await screen.findByRole('button', { name: 'Take it' });
    expect(screen.getByText(REPORT.url)).toBeTruthy();
    expect(screen.queryByRole('link', { name: REPORT.url })).toBeNull();
    await user.click(take);
    expect(api.takeAbuseReport).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Decide' }));
    await user.click(await screen.findByRole('combobox', { name: 'Decision' }));
    expect(screen.queryByRole('option', { name: 'Close the store' })).toBeNull();
    await user.click(screen.getByRole('option', { name: 'Suspend the store' }));
    await user.type(screen.getByLabelText('Reason'), reason);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Decide' }));
    await closed();
    expect(api.resolveAbuseReport.mock.lastCall?.[0]).toEqual({
      params: { reportId: IDS.report },
      body: { outcome: 'suspended', reason },
    });
  });

  it('enters one that came by email, without an address of who sent it', async () => {
    const { api, user } = renderConsole('/abuse-reports?status=resolved');
    await act(user, 'Enter a report', {
      Address: 'https://lamps.stores.example.com/',
      'What was reported': 'Spam',
    });
    await closed();
    expect(api.fileAbuseReport.mock.lastCall?.[0].body).toEqual({
      category: 'other',
      url: 'https://lamps.stores.example.com/',
      details: 'Spam',
      reporterEmail: null,
    });
  });

  it('shows what was decided', async () => {
    renderConsole(
      `/abuse-reports/${IDS.report}`,
      fakeApi({
        getAbuseReport: () =>
          Promise.resolve({
            ...REPORT,
            status: 'resolved',
            outcome: 'warned',
            resolution: 'Wrote to them',
            resolvedAt: REPORT.createdAt,
          }),
      }),
    );
    await screen.findByText('Wrote to them');
    expect(screen.getByRole('button', { name: 'Reopen' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Decide' })).toBeNull();
  });
});

describe('the platform itself (P7.4.6)', () => {
  it('retires a theme and releases a version again', async () => {
    const { api, user } = renderConsole('/themes');
    await act(user, 'Retire', { Reason: reason });
    await closed();
    expect(api.setThemeStatus.mock.lastCall?.[0]).toEqual({
      params: { themeId: IDS.theme },
      body: { status: 'retired', reason },
    });
    await act(user, 'Release', { Reason: reason });
    await closed();
    expect(api.setThemeVersionStatus.mock.lastCall?.[0]).toEqual({
      params: { themeId: IDS.theme, version: '1.0.0' },
      body: { status: 'released', reason },
    });
  });

  it('edits a flag for some of the stores', async () => {
    const { api, user } = renderConsole('/flags');
    await screen.findByText('1 store, 10% of stores');
    await act(user, 'Edit', { 'For this share of the stores, in percent': '25' });
    await waitFor(() => {
      expect(api.setConsoleFlag.mock.lastCall?.[0]).toEqual({
        params: { key: 'new.checkout' },
        body: {
          description: 'The new checkout',
          enabled: true,
          rules: { staff: false, percentage: 25, stores: [IDS.store] },
        },
      });
    });
  });

  it('publishes a version of a plan from the one before, and only what is a plan', async () => {
    const { api, user } = renderConsole('/plans');
    await user.click(await screen.findByRole('button', { name: 'New version' }));
    const dialog = within(await screen.findByRole('dialog'));
    const allows = dialog.getByLabelText<HTMLTextAreaElement>('What it allows');
    const before = allows.value;
    await user.clear(allows);
    await user.click(dialog.getByRole('button', { name: 'New version' }));
    await screen.findByText('This is not a valid value.');
    await user.click(allows);
    await user.paste(before);
    await user.clear(dialog.getByLabelText('Monthly'));
    await user.type(dialog.getByLabelText('Monthly'), '6,000,000');
    await user.click(dialog.getByRole('button', { name: 'New version' }));
    await closed();
    expect(api.publishConsolePlan.mock.lastCall?.[0].body).toMatchObject({
      code: 'growth',
      priceMonthly: 600_000_000,
      priceAnnual: 50_000_000,
      visibility: 'public',
      entitlements: { 'products.max': 100 },
    });
    await act(user, 'Offer');
    await closed();
    expect(api.setPlanVisibility.mock.lastCall?.[0].body).toEqual({ visibility: 'public' });
  });

  it('lists the staff, and what they did', async () => {
    renderConsole('/staff');
    await screen.findByText('Active');
    const { api, user } = renderConsole('/audit-log');
    await screen.findByText('store.suspended');
    expect(screen.getByText('Fraud')).toBeTruthy();
    await user.type(screen.getByRole('searchbox'), IDS.store);
    await user.click(screen.getByRole('button', { name: 'Filter' }));
    await waitFor(() => {
      expect(api.listPlatformAuditLog.mock.lastCall?.[0]?.query).toEqual({
        staffOnly: 'true',
        storeId: IDS.store,
      });
    });
    await user.click(await screen.findByRole('button', { name: 'Show everybody’s entries' }));
    await waitFor(() => {
      expect(api.listPlatformAuditLog.mock.lastCall?.[0]?.query).toMatchObject({
        staffOnly: 'false',
      });
    });
  });
});

describe('the figures (PLT-007)', () => {
  it('adds up what happened, and takes the last day of what there is', async () => {
    const { api, user } = renderConsole('/');
    const orders = within(await screen.findByRole('region', { name: 'Orders' }));
    expect(orders.getByText('7')).toBeTruthy();
    const stores = within(screen.getByRole('region', { name: 'Working stores' }));
    expect(stores.getAllByText('11').length).toBeGreaterThan(0);
    // In the currency's own units on the axis too, and nothing on the day without orders.
    const value = screen.getByRole('region', { name: 'Value of the orders, IRR' });
    expect(within(value).getByText('10K')).toBeTruthy();
    expect(within(value).getByRole('slider').getAttribute('aria-valuetext')).toMatch(
      /^Dec 20, 2026: IRR\s0\.00$/,
    );
    await user.click(screen.getByRole('link', { name: '90 days' }));
    await waitFor(() => {
      expect(api.getPlatformMetrics.mock.lastCall?.[0]).toEqual({ query: { days: '90' } });
    });
  });

  it('says so when nothing was counted yet', async () => {
    renderConsole(
      '/',
      fakeApi({ getPlatformMetrics: () => Promise.resolve({ updatedAt: null, series: [] }) }),
    );
    await screen.findByText('No figures for this period.');
  });
});

describe('announcements (P7.9.5)', () => {
  it('announces something in both languages, until a day', async () => {
    const { api, user } = renderConsole('/announcements');
    expect(await screen.findByText('On Friday at 02:00.')).toBeTruthy();
    await act(user, 'Announce', {
      'Title in English': 'New prices',
      'Text in English': 'From March.',
      'Title in Persian': 'قیمت‌های تازه',
      'Text in Persian': 'از اسفند.',
      Ends: '2027-03-01T00:00',
    });
    await closed();
    expect(api.publishAnnouncement).toHaveBeenCalledWith({
      body: {
        tone: 'info',
        url: null,
        startsAt: null,
        endsAt: '2027-03-01T00:00:00.000Z',
        texts: {
          en: { title: 'New prices', body: 'From March.' },
          fa: { title: 'قیمت‌های تازه', body: 'از اسفند.' },
        },
      },
    });
  });

  it('ends one', async () => {
    const { api, user } = renderConsole('/announcements');
    await act(user, 'End');
    await closed();
    expect(api.endAnnouncement).toHaveBeenCalledWith({
      params: { announcementId: IDS.announcement },
    });
  });
});

describe('the waitlist (P7.10.2)', () => {
  it('shows who waits, and invites the next of them', async () => {
    const { api, user } = renderConsole('/waitlist');
    expect(await screen.findByText('2 people wait, 10 invited so far.')).toBeTruthy();
    expect(screen.getByText('Sign-up is by invitation')).toBeTruthy();
    expect(screen.getByText('sara@example.com')).toBeTruthy();
    await act(user, 'Invite the next', { 'How many': '2' });
    await closed();
    expect(api.inviteFromWaitlist).toHaveBeenCalledWith({ body: { next: 2 } });
  });

  it('invites one address in its language', async () => {
    const { api, user } = renderConsole('/waitlist');
    await act(user, 'Invite an address', { Email: 'new@example.com' });
    await closed();
    expect(api.inviteFromWaitlist).toHaveBeenCalledWith({
      body: { email: 'new@example.com', locale: 'en' },
    });
  });
});

describe('the funnel (P7.9.2)', () => {
  it('shows each step with its share of the one before', async () => {
    const counts = {
      'funnel.site_visited': 200,
      'funnel.sign_up_opened': 50,
      'accounts.created': 20,
      'funnel.verified': 10,
    } as const;
    renderConsole(
      '/',
      fakeApi({
        getPlatformMetrics: () =>
          Promise.resolve({
            updatedAt: null,
            series: Object.entries(counts).map(([metric, value]) => ({
              metric: metric as keyof typeof counts,
              currency: null,
              points: [
                { day: '2026-12-19', value: value / 2 },
                { day: '2026-12-20', value: value / 2 },
              ],
            })),
          }),
      }),
    );
    const table = await screen.findByRole('table', { name: 'From the site to a paying store' });
    const row = (name: string) => within(table).getByRole('row', { name: new RegExp(name) });
    expect(row('Opened the sign-up page').textContent).toContain('5025%');
    expect(row('Confirmed the email address').textContent).toContain('1050%');
    expect(row('Created a store').textContent).toContain('00%');
    // What is in the funnel alone has no chart of its own.
    expect(screen.queryByRole('heading', { name: /verified/i })).toBeNull();
  });
});
