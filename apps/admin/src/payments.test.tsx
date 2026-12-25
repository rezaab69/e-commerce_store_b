import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { fakeApi, IDS, me, PAYMENT_METHODS, problem, STORE, storeOfMe } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';
import {
  createBody,
  paymentFieldOf,
  paymentMethodIssues,
  paymentMethodValues,
  updateBody,
} from './payments/payment-method-form.ts';

const PAYMENTS = `/stores/${IDS.store}/settings/payments`;
const MERCHANT_ID = '1344b5d4-0048-11e8-94db-005056a205be';
const params = { storeId: IDS.store };
const { zarinpal, cash } = PAYMENT_METHODS;

const inRials = () => Promise.resolve({ ...STORE, currencyCode: 'IRR' });

describe('Settings → Payments (P4.6.7)', () => {
  it('lists the methods and says that test mode is on', async () => {
    renderAdmin(PAYMENTS);
    const table = await screen.findByRole('table', { name: 'Payment methods' });
    const [online, onDelivery] = within(table).getAllByRole('row').slice(1);
    if (online === undefined || onDelivery === undefined) throw new Error('two are listed');

    expect(screen.getByText('Test mode is on')).toBeTruthy();
    expect(within(online).getByText('Test')).toBeTruthy();
    expect(within(online).getByText('On')).toBeTruthy();
    expect(within(online).getByText('Merchant ID ends in 05be')).toBeTruthy();
    expect(within(onDelivery).getByText('Off')).toBeTruthy();
    // Cash is there; the other manual method can be added, and no gateway takes this currency.
    expect(await screen.findByRole('button', { name: 'Add Bank transfer' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add Cash on delivery' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Connect Zarinpal' })).toBeNull();
    expect(screen.getAllByText(/It takes Iranian Rial only/)).toHaveLength(2);
  });

  it('shows no test mode once only live methods are on', async () => {
    const api = fakeApi({
      listPaymentProviders: () =>
        Promise.resolve({
          data: [
            { ...zarinpal, enabled: false },
            { ...cash, enabled: true },
          ],
        }),
    });
    renderAdmin(PAYMENTS, api);
    await screen.findByRole('table', { name: 'Payment methods' });

    expect(screen.queryByText('Test mode is on')).toBeNull();
  });

  it('connects a gateway: checked first, in the mode that is free', async () => {
    const api = fakeApi({
      getStore: inRials,
      createPaymentProvider: () => Promise.resolve({ ...zarinpal, mode: 'live' }),
    });
    const { user } = renderAdmin(PAYMENTS, api);
    await user.click(await screen.findByRole('button', { name: 'Connect Zarinpal' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add Zarinpal' });
    const save = within(dialog).getByRole('button', { name: 'Save payment method' });
    // The store has a test account: this one is live.
    expect(within(dialog).queryByText('This is a test account')).toBeNull();
    await user.clear(within(dialog).getByLabelText('Name'));
    await user.type(within(dialog).getByLabelText('Merchant ID'), '1234');
    await user.click(save);
    expect(within(dialog).getByText('Give the method a name.')).toBeTruthy();
    expect(within(dialog).getByText(/^Enter the merchant ID/)).toBeTruthy();
    expect(api.createPaymentProvider).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText('Name'), 'Bank card');
    await user.clear(within(dialog).getByLabelText('Merchant ID'));
    await user.type(within(dialog).getByLabelText('Merchant ID'), MERCHANT_ID);
    await user.click(save);
    expect(await screen.findByText('Payment method saved')).toBeTruthy();
    expect(api.createPaymentProvider).toHaveBeenCalledWith({
      params,
      body: {
        provider: 'zarinpal',
        mode: 'live',
        displayName: 'Bank card',
        credentials: { merchantId: MERCHANT_ID },
        enabled: true,
      },
    });
  });

  it('connects Zibal: its test account needs no ID, a live one its own', async () => {
    const api = fakeApi({
      getStore: inRials,
      listPaymentProviders: () => Promise.resolve({ data: [] }),
      createPaymentProvider: () => Promise.resolve(zarinpal),
    });
    const { user } = renderAdmin(PAYMENTS, api);
    await user.click(await screen.findByRole('button', { name: 'Connect Zibal' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add Zibal' });
    const save = within(dialog).getByRole('button', { name: 'Save payment method' });
    expect(within(dialog).getByText(/It needs no ID/)).toBeTruthy();
    expect(within(dialog).queryByLabelText('Merchant ID')).toBeNull();

    await user.click(within(dialog).getByLabelText('Account'));
    await user.click(await screen.findByRole('option', { name: 'Live' }));
    await user.click(save);
    expect(within(dialog).getByText(/as the Zibal panel shows it/)).toBeTruthy();
    await user.click(within(dialog).getByLabelText('Account'));
    await user.click(await screen.findByRole('option', { name: 'Test' }));
    await user.click(save);
    await waitFor(() => {
      expect(api.createPaymentProvider.mock.lastCall?.[0].body).toEqual({
        provider: 'zibal',
        mode: 'test',
        displayName: 'Pay online with Zibal',
        credentials: { merchantId: 'zibal' },
        enabled: true,
      });
    });
  });

  it('edits an account without its credential, which is never shown', async () => {
    const api = fakeApi({ updatePaymentProvider: () => Promise.resolve(zarinpal) });
    const { user } = renderAdmin(PAYMENTS, api);
    await user.click(await screen.findByRole('button', { name: 'Edit Pay online (Test)' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Zarinpal' });
    const credential = within(dialog).getByLabelText<HTMLInputElement>('Merchant ID');

    expect(credential.value).toBe('');
    expect(within(dialog).getByText(/The stored ID ends in 05be/)).toBeTruthy();
    expect(within(dialog).getByText('This is a test account')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Save payment method' }));
    expect(await screen.findByText('Payment method saved')).toBeTruthy();
    expect(api.updatePaymentProvider).toHaveBeenCalledWith({
      params: { ...params, paymentProviderId: zarinpal.id },
      body: { displayName: 'Pay online', enabled: true },
    });
  });

  it('adds a manual method, and says where the API refuses it', async () => {
    const api = fakeApi({
      createPaymentProvider: () =>
        Promise.reject(
          problem(422, { errors: [{ path: 'instructions', code: 'too_big', message: 'x' }] }),
        ),
    });
    const { user } = renderAdmin(PAYMENTS, api);
    await user.click(await screen.findByRole('button', { name: 'Add Bank transfer' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add Bank transfer' });
    expect(within(dialog).queryByLabelText('Merchant ID')).toBeNull();
    await user.type(within(dialog).getByLabelText('Instructions'), 'Account 12');
    const save = within(dialog).getByRole('button', { name: 'Save payment method' });
    await user.click(save);
    expect(await within(dialog).findByText('Use at most 1,000 characters.')).toBeTruthy();

    api.createPaymentProvider.mockImplementation(() =>
      Promise.reject(problem(409, { code: 'conflict' })),
    );
    await user.click(save);
    await waitFor(() => {
      expect(within(dialog).getAllByRole('alert').length).toBeGreaterThan(0);
    });
    expect(api.createPaymentProvider).toHaveBeenLastCalledWith({
      params,
      body: {
        provider: 'bank_transfer',
        displayName: 'Bank transfer',
        instructions: 'Account 12',
        enabled: true,
      },
    });
  });

  it('turns a method on and off in place', async () => {
    const api = fakeApi({
      updatePaymentProvider: () => Promise.resolve({ ...cash, enabled: true }),
    });
    const { user } = renderAdmin(PAYMENTS, api);
    await user.click(await screen.findByRole('button', { name: 'Turn on Cash' }));

    expect(await screen.findByText('Cash is on')).toBeTruthy();
    expect(api.updatePaymentProvider).toHaveBeenCalledWith({
      params: { ...params, paymentProviderId: cash.id },
      body: { enabled: true },
    });
    api.updatePaymentProvider.mockImplementation(() => Promise.reject(problem(500)));
    await user.click(screen.getByRole('button', { name: 'Turn off Pay online (Test)' }));
    expect(await screen.findByText('The change was not saved')).toBeTruthy();
  });

  it('deletes a method after a question, and explains why it cannot', async () => {
    const api = fakeApi({
      deletePaymentProvider: () => Promise.reject(problem(409, { code: 'conflict' })),
    });
    const { user } = renderAdmin(PAYMENTS, api);
    const ask = async () => {
      await user.click(await screen.findByRole('button', { name: 'Delete Cash' }));
      const dialog = await screen.findByRole('alertdialog', { name: 'Delete Cash?' });
      await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    };
    await ask();
    expect(await screen.findByText('The payment method was not deleted')).toBeTruthy();
    api.deletePaymentProvider.mockImplementation(() => Promise.resolve(undefined));
    await ask();
    expect(await screen.findByText('Payment method deleted')).toBeTruthy();
  });

  it('begins empty, and shows a load that failed', async () => {
    const api = fakeApi({ listPaymentProviders: () => Promise.reject(problem(500)) });
    const { user } = renderAdmin(PAYMENTS, api);
    expect(await screen.findByText('The payment methods could not be loaded')).toBeTruthy();
    api.listPaymentProviders.mockImplementation(() => Promise.resolve({ data: [] }));
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText(/No payment methods yet/)).toBeTruthy();
  });

  it('is closed to a role without payments:manage', async () => {
    const api = fakeApi({
      getMe: () =>
        Promise.resolve(
          me({ stores: [storeOfMe({ permissions: ['store:read', 'settings:read'] })] }),
        ),
    });
    renderAdmin(PAYMENTS, api);

    await waitFor(() => {
      expect(screen.getAllByRole('heading').length).toBeGreaterThan(0);
    });
    expect(screen.queryByRole('table', { name: 'Payment methods' })).toBeNull();
    expect(api.listPaymentProviders).not.toHaveBeenCalled();
  });
});

describe('the form of a payment method', () => {
  const values = paymentMethodValues(null, { displayName: 'Online', mode: 'test' });

  it('needs the credential of a new account, and of an old one only when it is replaced', () => {
    expect(paymentMethodIssues('zarinpal', values, true)).toEqual([
      { path: 'merchantId', code: 'invalid_format' },
    ]);
    expect(paymentMethodIssues('zarinpal', values, false)).toEqual([]);
    expect(paymentMethodIssues('bank_transfer', values, true)).toEqual([]);
  });

  it('sends each kind its own fields', () => {
    const filled = { ...values, merchantId: ` ${MERCHANT_ID} `, instructions: 'Pay' };

    expect(createBody('bank_transfer', filled)).toEqual({
      provider: 'bank_transfer',
      displayName: 'Online',
      instructions: 'Pay',
      enabled: true,
    });
    expect(updateBody('zarinpal', filled)).toEqual({
      displayName: 'Online',
      enabled: true,
      credentials: { merchantId: MERCHANT_ID },
    });
    expect(updateBody('bank_transfer', filled)).toEqual({
      displayName: 'Online',
      instructions: 'Pay',
      enabled: true,
    });
  });

  it('knows the field of an issue of the API', () => {
    expect(paymentFieldOf('credentials.merchantId')).toBe('merchantId');
    expect(paymentFieldOf('enabled')).toBe('enabled');
    expect(paymentFieldOf('provider')).toBeNull();
  });
});
