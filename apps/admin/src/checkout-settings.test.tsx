import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { fakeApi, IDS, me, problem, storeOfMe } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';

const readOnly = () =>
  Promise.resolve(me({ stores: [storeOfMe({ permissions: ['store:read', 'settings:read'] })] }));

describe('Settings → Checkout (CHK-011)', () => {
  const PATH = `/stores/${IDS.store}/settings/checkout`;
  const SAVED = {
    phone: 'optional',
    company: 'hidden',
    orderNotes: false,
    marketingOptIn: true,
    termsRequired: false,
    version: 3,
  } as const;

  it('saves what shoppers are asked for, after a change made meanwhile', async () => {
    const api = fakeApi({
      getCheckoutSettings: () => Promise.resolve(SAVED),
      updateCheckoutSettings: () =>
        Promise.reject(problem(412, { current: { ...SAVED, version: 7 } })),
    });
    const { user } = renderAdmin(PATH, api);
    await user.click(await screen.findByLabelText('Phone number'));
    await user.click(await screen.findByRole('option', { name: 'Required' }));
    await user.click(screen.getByLabelText('Ask shoppers to accept your terms'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText('The store’s settings changed while you were here'),
    ).toBeTruthy();

    api.updateCheckoutSettings.mockImplementation(() => Promise.reject(problem(500)));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('The settings were not saved')).toBeTruthy();

    api.updateCheckoutSettings.mockImplementation(() =>
      Promise.resolve({ ...SAVED, phone: 'required', termsRequired: true, version: 8 }),
    );
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Settings saved')).toBeTruthy();
    expect(api.updateCheckoutSettings).toHaveBeenLastCalledWith({
      params: { storeId: IDS.store },
      body: {
        phone: 'required',
        company: 'hidden',
        orderNotes: false,
        marketingOptIn: true,
        termsRequired: true,
      },
      expectedVersion: 7,
    });
  });

  it('can be read by a role that cannot change it, and tried again when it fails', async () => {
    const api = fakeApi({
      getMe: readOnly,
      getCheckoutSettings: () => Promise.reject(problem(422)),
    });
    const { user } = renderAdmin(PATH, api);
    const retry = await screen.findByRole('button', { name: 'Try again' });
    api.getCheckoutSettings.mockImplementation(() => Promise.resolve(SAVED));
    await user.click(retry);
    expect(await screen.findByText(/You can view these settings/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });
});
