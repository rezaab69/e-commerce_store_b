import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { analystMe, BILLING, fakeApi, IDS, me, storeOfMe, STORE } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';
import type { Me, MeStore } from './api.ts';

const HOME = `/stores/${IDS.store}`;

const inState = (me: Me, changes: Partial<MeStore>): Me => ({
  ...me,
  stores: me.stores.map((store) => ({ ...store, ...changes })),
});

describe('what a store’s state means, on every page (TEN-006)', () => {
  it('says nothing while the store runs', async () => {
    renderAdmin(
      HOME,
      fakeApi({ getMe: () => Promise.resolve(inState(me(), { status: 'active' })) }),
    );
    await screen.findByRole('heading', { name: 'Home' });
    expect(screen.queryByText('Your plan is not paid for')).toBeNull();
    expect(screen.queryByText('This store is closed to shoppers')).toBeNull();
  });

  it('says until when an unpaid store stays open, to those who can pay', async () => {
    const api = fakeApi({
      getMe: () => Promise.resolve(inState(me(), { status: 'past_due' })),
      getBilling: () =>
        Promise.resolve({
          ...BILLING,
          subscription: {
            ...BILLING.subscription,
            status: 'past_due',
            stopsAt: '2027-01-22T09:00:00.000Z',
          },
        }),
    });
    renderAdmin(HOME, api);
    expect(await screen.findByText(/closes to shoppers on January 22, 2027/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go to your plan' })).toBeTruthy();
  });

  it('asks nothing of staff who cannot pay', async () => {
    const api = fakeApi({
      getMe: () => Promise.resolve(inState(analystMe(), { status: 'past_due' })),
    });
    renderAdmin(HOME, api);
    await screen.findByRole('heading', { name: 'Home' });
    expect(screen.queryByText('Your plan is not paid for')).toBeNull();
    expect(api.getBilling).not.toHaveBeenCalled();
  });

  it.each([
    ['billing', /Paying brings the store back/, 1],
    ['platform', /Contact support/, 0],
  ] as const)('says what a suspension by %s means', async (suspendedBy, text, links) => {
    const api = fakeApi({
      getMe: () => Promise.resolve(inState(me(), { status: 'suspended', suspendedBy })),
    });
    renderAdmin(HOME, api);
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.queryAllByRole('link', { name: 'Go to your plan' })).toHaveLength(links);
  });

  it('reopens a closed store, before its data is deleted', async () => {
    let answer = inState(me(), { status: 'closed', deletesAt: '2027-01-22T09:00:00.000Z' });
    const api = fakeApi({
      getMe: () => Promise.resolve(answer),
      reopenStore: () => {
        answer = inState(answer, { status: 'active', deletesAt: null });
        return Promise.resolve(STORE);
      },
    });
    const { user } = renderAdmin(HOME, api);
    expect(
      await screen.findByText(/until January 22, 2027\. Then its data is deleted/),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Reopen the store' }));
    await waitFor(() => {
      expect(screen.queryByText('This store is closed')).toBeNull();
    });
  });
});

describe('closing a store (TEN-009)', () => {
  it('offers the exports, and closes once the handle is typed', async () => {
    const api = fakeApi({ closeStore: () => Promise.resolve({ ...STORE, status: 'closed' }) });
    const { user } = renderAdmin(`${HOME}/settings/general`, api);

    const section = await screen.findByRole('region', { name: 'Close this store' });
    expect(
      within(section).getByRole('link', { name: 'export your products, customers and orders' }),
    ).toBeTruthy();
    await user.click(within(section).getByRole('button', { name: 'Close the store' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Close Northwind Lamps?' });
    const confirm = within(dialog).getByRole<HTMLButtonElement>('button', {
      name: 'Close the store',
    });
    expect(confirm.disabled).toBe(true);
    await user.type(within(dialog).getByRole('textbox'), 'northwind');
    await user.click(confirm);
    await waitFor(() => {
      expect(api.closeStore.mock.calls[0]?.[0]).toMatchObject({
        body: { confirmation: 'northwind' },
      });
    });
  });

  it('is for owners only', async () => {
    const permissions = storeOfMe().permissions.filter((key) => key !== 'store:close');
    const api = fakeApi({ getMe: () => Promise.resolve(inState(me(), { permissions })) });
    renderAdmin(`${HOME}/settings/general`, api);
    await screen.findByRole('heading', { name: 'General' });
    expect(screen.queryByRole('region', { name: 'Close this store' })).toBeNull();
  });
});
