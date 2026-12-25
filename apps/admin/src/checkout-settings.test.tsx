import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { fakeApi, IDS, me, PAYMENT_METHODS, problem, storeOfMe } from '../test/fake-api.ts';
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
    captureMode: 'automatic',
    recovery: { enabled: true, afterHours: 10, discountCode: 'GONE' },
    version: 3,
  } as const;

  it('says which methods can hold a payment, and takes them later when asked to (PAY-009)', async () => {
    const holding = {
      ...PAYMENT_METHODS.zarinpal,
      displayName: 'Card',
      canHoldPayments: true,
    };
    const api = fakeApi({
      getCheckoutSettings: () => Promise.resolve(SAVED),
      listPaymentProviders: () => Promise.resolve({ data: [holding, PAYMENT_METHODS.cash] }),
      updateCheckoutSettings: () =>
        Promise.resolve({ ...SAVED, captureMode: 'manual', version: 4 }),
    });
    const { user } = renderAdmin(PATH, api);
    expect(await screen.findByText(/Payments with Card can wait/)).toBeTruthy();
    await user.click(screen.getByLabelText('When payments are taken'));
    await user.click(await screen.findByRole('option', { name: /^Later/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Settings saved')).toBeTruthy();
    expect(api.updateCheckoutSettings.mock.lastCall?.[0].body).toMatchObject({
      captureMode: 'manual',
    });
  });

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
        captureMode: 'automatic',
        recovery: SAVED.recovery,
      },
      expectedVersion: 7,
    });
  });

  it('says whether shoppers are reminded of what they left, when, and with which code', async () => {
    const saved = { ...SAVED, recovery: { enabled: false, afterHours: 24, discountCode: '' } };
    const api = fakeApi({
      getCheckoutSettings: () => Promise.resolve(SAVED),
      updateCheckoutSettings: () => Promise.resolve({ ...saved, version: 4 }),
    });
    const { user } = renderAdmin(PATH, api);
    // The plan of the example has none.
    expect(await screen.findByText(/Your plan does not include these emails/)).toBeTruthy();
    await user.click(screen.getByLabelText('Remind shoppers of what they left'));
    await user.click(screen.getByLabelText('Abandoned after'));
    await user.click(await screen.findByRole('option', { name: '24 hours' }));
    await user.click(screen.getByLabelText('Discount code to offer'));
    // The code chosen before stays on the list, though it has ended.
    expect(await screen.findByRole('option', { name: 'GONE' })).toBeTruthy();
    await user.click(await screen.findByRole('option', { name: 'None' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Settings saved')).toBeTruthy();
    expect(api.updateCheckoutSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({ recovery: saved.recovery }) as unknown,
      }),
    );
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
