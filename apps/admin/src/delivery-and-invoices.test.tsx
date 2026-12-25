import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { fakeApi, IDS, me, PICKUP, problem, storeOfMe } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';

const SETTINGS = `/stores/${IDS.store}/settings`;

const readOnly = () =>
  Promise.resolve(me({ stores: [storeOfMe({ permissions: ['store:read', 'settings:read'] })] }));

describe('pickup and local delivery (FUL-004, P6.7.4)', () => {
  it('are listed under the zones, and an area is added', async () => {
    const api = fakeApi({
      createDeliveryOption: () =>
        Promise.resolve({ ...PICKUP, kind: 'local_delivery', name: 'By bicycle' }),
    });
    const { user } = renderAdmin(`${SETTINGS}/shipping`, api);
    const pickup = await screen.findByRole('region', { name: 'Pickup' });
    expect(within(pickup).getByText('Collect in store')).toBeTruthy();
    expect(within(pickup).getByText(/Marktplatz 1/)).toBeTruthy();
    expect(screen.getByText('No area you deliver to yet.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Add delivery area' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add delivery area' });
    const save = within(dialog).getByRole('button', { name: 'Save' });
    await user.click(save);
    expect(await within(dialog).findByText('Give it a name.')).toBeTruthy();
    expect(within(dialog).getByText('Enter a price, or 0 when it is free.')).toBeTruthy();
    await user.type(within(dialog).getByLabelText('Name'), 'By bicycle');
    await user.type(within(dialog).getByLabelText('Price (EUR)'), '3.50');
    await user.type(
      within(dialog).getByLabelText('Cities (optional)'),
      'Berlin{enter}Potsdam, Berlin',
    );
    await user.type(within(dialog).getByLabelText('Postal codes beginning with (optional)'), '101');
    await user.click(save);
    await waitFor(() => {
      expect(api.listDeliveryOptions).toHaveBeenCalledTimes(2);
    });
    expect(api.createDeliveryOption.mock.lastCall?.[0].body).toEqual({
      kind: 'local_delivery',
      name: 'By bicycle',
      price: { amount: 350 },
      instructions: '',
      countryCode: 'DE',
      regionCode: '',
      cities: ['Berlin', 'Potsdam'],
      postalPrefixes: ['101'],
      minOrderAmount: 0,
      isActive: true,
    });
  });

  it('are changed and deleted', async () => {
    const api = fakeApi({
      updateDeliveryOption: () => Promise.resolve(PICKUP),
      deleteDeliveryOption: () => Promise.resolve(undefined),
    });
    const { user } = renderAdmin(`${SETTINGS}/shipping`, api);
    await user.click(await screen.findByRole('button', { name: 'Edit Collect in store' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit pickup place' });
    expect(within(dialog).queryByLabelText('Country')).toBeNull();
    await user.click(within(dialog).getByLabelText('Offer this at checkout'));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(api.updateDeliveryOption.mock.lastCall?.[0].body).toMatchObject({
        name: 'Collect in store',
        isActive: false,
      });
    });
    await user.click(await screen.findByRole('button', { name: 'Delete Collect in store' }));
    const asked = await screen.findByRole('alertdialog', { name: 'Delete Collect in store?' });
    await user.click(within(asked).getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(api.deleteDeliveryOption).toHaveBeenCalledWith({
        params: { storeId: IDS.store, deliveryOptionId: PICKUP.id },
      });
    });
  });

  it('can be read by a role that cannot change them', async () => {
    renderAdmin(`${SETTINGS}/shipping`, fakeApi({ getMe: readOnly }));
    expect(await screen.findByText('Collect in store')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add pickup place' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit Collect in store' })).toBeNull();
  });
});

describe('Settings → Invoices (ORD-006, P6.7.1)', () => {
  it('saves how invoices are numbered and what is on them', async () => {
    const api = fakeApi({
      updateInvoiceSettings: () =>
        Promise.reject(
          problem(422, {
            code: 'validation_error',
            errors: [{ path: 'prefix', code: 'invalid_format', message: 'No.' }],
          }),
        ),
    });
    const { user } = renderAdmin(`${SETTINGS}/invoices`, api);
    await user.click(await screen.findByLabelText('Invoice numbers'));
    await user.click(await screen.findByRole('option', { name: /^Their own/ }));
    await user.type(screen.getByLabelText('Prefix'), 'INV-');
    await user.type(screen.getByLabelText('Tax number'), 'DE 12');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Use letters, digits and signs only.')).toBeTruthy();
    const saved = {
      numbering: 'own' as const,
      prefix: 'INV-',
      taxId: 'DE 12',
      footer: '',
    };
    api.updateInvoiceSettings.mockImplementation(() => Promise.resolve({ ...saved, version: 2 }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    });
    expect(api.updateInvoiceSettings.mock.lastCall?.[0]).toMatchObject({
      body: saved,
      expectedVersion: 1,
    });
  });
});
