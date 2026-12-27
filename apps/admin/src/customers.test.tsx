import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  CUSTOMER,
  CUSTOMER_ADDRESS,
  fakeApi,
  IDS,
  me,
  problem,
  storeOfMe,
} from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';

const CUSTOMERS = `/stores/${IDS.store}/customers`;
const PAGE = `${CUSTOMERS}/${CUSTOMER.id}`;

const readOnly = () =>
  Promise.resolve(
    me({ stores: [storeOfMe({ permissions: ['store:read', 'customers:read', 'settings:read'] })] }),
  );

describe('Customers (CUS-001, P4.3.6)', () => {
  it('lists customers with their account and consent, and filters in the address', async () => {
    const { api, router, user } = renderAdmin(CUSTOMERS);

    const table = await screen.findByRole('table', { name: 'Customers' });
    expect(within(table).getByRole('link', { name: 'Ada Byron' })).toBeTruthy();
    expect(within(table).getByText('Registered')).toBeTruthy();
    expect(within(table).getByText('Subscribed')).toBeTruthy();

    await user.type(screen.getByLabelText('Search customers'), 'ada');
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({ q: 'ada' });
    });
    await user.click(screen.getByRole('combobox', { name: 'Account' }));
    await user.click(await screen.findByRole('option', { name: 'Disabled' }));
    await waitFor(() => {
      expect(api.listCustomers).toHaveBeenLastCalledWith(
        {
          params: { storeId: IDS.store },
          query: expect.objectContaining({ q: 'ada', state: 'disabled' }) as unknown,
        },
        expect.anything(),
      );
    });
    await user.click(screen.getByRole('button', { name: /Disabled/ }));
    await waitFor(() => {
      expect(router.state.location.search).toEqual({ q: 'ada' });
    });
  });

  it('says what the list is for while it is empty, and when nothing matches', async () => {
    const api = fakeApi({
      listCustomers: () =>
        Promise.resolve({ data: [], page: { nextCursor: null, hasMore: false } }),
    });
    const { user } = renderAdmin(`${CUSTOMERS}?state=guest`, api);
    expect(await screen.findByText('No customers match')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('Your customers will appear here')).toBeTruthy();
  });

  it('adds a customer, checked before it is sent, and opens their page', async () => {
    const api = fakeApi({
      createCustomer: () => Promise.reject(problem(409, { code: 'conflict' })),
    });
    const { router, user } = renderAdmin(`${CUSTOMERS}/new`, api);

    await user.type(await screen.findByLabelText('Email'), 'ada');
    await user.click(screen.getByRole('button', { name: 'Add customer' }));
    expect(await screen.findByText('Enter an email address like name@example.com.')).toBeTruthy();
    expect(api.createCustomer).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText('Email'), '@example.com');
    await user.type(screen.getByLabelText('Tags'), 'wholesale, vip, VIP');
    await user.click(screen.getByRole('button', { name: 'Add customer' }));
    expect(await screen.findByText('Another customer has this email.')).toBeTruthy();

    api.createCustomer.mockImplementation(() => Promise.resolve(CUSTOMER));
    await user.click(screen.getByRole('button', { name: 'Add customer' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(PAGE);
    });
    expect(api.createCustomer).toHaveBeenLastCalledWith({
      params: { storeId: IDS.store },
      body: {
        email: 'ada@example.com',
        firstName: '',
        lastName: '',
        phone: '',
        note: '',
        tags: ['wholesale', 'vip'],
        acceptsMarketing: false,
      },
    });
  });

  it('shows when and where consent was given, and saves a change', async () => {
    const api = fakeApi({
      updateCustomer: ({ body }) =>
        Promise.resolve({ ...CUSTOMER, note: body.note ?? '', version: 4 }),
    });
    const { user } = renderAdmin(PAGE, api);

    expect(await screen.findByRole('heading', { name: 'Ada Byron' })).toBeTruthy();
    expect(screen.getByText(/Agreed on .*2026.* \(in their account\)\./)).toBeTruthy();
    await user.type(screen.getByLabelText('Note'), ' Likes tea.');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Customer saved')).toBeTruthy();
    expect(api.updateCustomer).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({ note: 'Prefers brass. Likes tea.' }) as unknown,
        expectedVersion: 3,
      }),
    );
  });

  it('says when someone else changed the customer, and saves over it on request', async () => {
    const theirs = { ...CUSTOMER, firstName: 'Augusta', version: 5 };
    const api = fakeApi({
      updateCustomer: () => Promise.reject(problem(412, { current: theirs })),
    });
    const { user } = renderAdmin(PAGE, api);

    await user.type(await screen.findByLabelText('Phone'), '123');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Someone else changed this customer')).toBeTruthy();
    api.updateCustomer.mockImplementation(() => Promise.resolve({ ...theirs, version: 6 }));
    await user.click(screen.getByRole('button', { name: 'Save mine over it' }));
    expect(await screen.findByText('Customer saved')).toBeTruthy();
    expect(api.updateCustomer).toHaveBeenLastCalledWith(
      expect.objectContaining({ expectedVersion: 5 }),
    );
  });

  it('loads the other version on request', async () => {
    const theirs = { ...CUSTOMER, firstName: 'Augusta', version: 5 };
    const api = fakeApi({
      updateCustomer: () => Promise.reject(problem(412, { current: theirs })),
    });
    const { user } = renderAdmin(PAGE, api);
    await user.type(await screen.findByLabelText('Phone'), '123');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(await screen.findByRole('button', { name: 'Reload theirs' }));
    expect(await screen.findByRole('heading', { name: 'Augusta Byron' })).toBeTruthy();
    expect(screen.getByLabelText('Phone')).toHaveProperty('value', '');
  });

  it('puts the API’s issues on their fields, and tells any other failure', async () => {
    const api = fakeApi({
      updateCustomer: () =>
        Promise.reject(
          problem(422, { errors: [{ path: 'tags[0]', code: 'too_big', message: 'x' }] }),
        ),
    });
    const { user } = renderAdmin(PAGE, api);
    await user.type(await screen.findByLabelText('Tags'), ', x');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Use at most 50 tags of 40 characters.')).toBeTruthy();
    api.updateCustomer.mockImplementation(() => Promise.reject(problem(500)));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('The customer was not saved')).toBeTruthy();
  });

  it('turns the account off after asking, and on again', async () => {
    const api = fakeApi({
      updateCustomer: ({ body }) =>
        Promise.resolve({
          ...CUSTOMER,
          state: body.disabled === true ? ('disabled' as const) : ('guest' as const),
          version: 4,
        }),
    });
    const { user } = renderAdmin(PAGE, api);
    await user.click(await screen.findByRole('button', { name: 'Disable account' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Disable the account of Ada Byron?',
    });
    await user.click(within(dialog).getByRole('button', { name: 'Disable account' }));
    expect(await screen.findByText('Cannot sign in.')).toBeTruthy();
    expect(api.updateCustomer).toHaveBeenLastCalledWith(
      expect.objectContaining({ body: { disabled: true }, expectedVersion: 3 }),
    );
    await user.click(screen.getByRole('button', { name: 'Enable account' }));
    expect(await screen.findByText('Has not signed in yet.')).toBeTruthy();
    expect(api.updateCustomer).toHaveBeenLastCalledWith(
      expect.objectContaining({ body: { disabled: false }, expectedVersion: 4 }),
    );
  });

  it('shows everything and changes nothing for a role that only reads', async () => {
    renderAdmin(PAGE, fakeApi({ getMe: readOnly }));
    expect(await screen.findByText(/your role does not let you change it/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Disable account' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add address' })).toBeNull();
    expect(screen.getByText(/United Kingdom/)).toBeTruthy();
  });
});

// Typing through a whole address takes long on a busy runner, as in the create-store wizard.
describe('a customer’s addresses', { timeout: 60_000 }, () => {
  it('are added in the store’s country, and refused fields are named', async () => {
    const api = fakeApi({
      createCustomerAddress: () =>
        Promise.reject(
          problem(422, { errors: [{ path: 'postalCode', code: 'invalid', message: 'x' }] }),
        ),
    });
    const { user } = renderAdmin(PAGE, api);
    await user.click(await screen.findByRole('button', { name: 'Add address' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add address' });
    const save = within(dialog).getByRole('button', { name: 'Save address' });
    await user.click(save);
    expect(await within(dialog).findByText('Enter the address.')).toBeTruthy();
    await user.type(within(dialog).getByLabelText('Address'), 'Hauptstr. 1');
    await user.type(within(dialog).getByLabelText('City'), 'Berlin');
    await user.type(within(dialog).getByLabelText('Postal code'), '1');
    await user.click(save);
    expect(
      await within(dialog).findByText('This postal code does not match the country.'),
    ).toBeTruthy();
    expect(api.createCustomerAddress).not.toHaveBeenCalled();
    await user.type(within(dialog).getByLabelText('Postal code'), '0115');
    await user.click(save);
    expect(await within(dialog).findByText('x')).toBeTruthy();

    api.createCustomerAddress.mockImplementation(() => Promise.reject(problem(500)));
    await user.click(save);
    expect(await within(dialog).findByRole('alert')).toBeTruthy();

    api.createCustomerAddress.mockImplementation(({ body }) =>
      Promise.resolve({ ...CUSTOMER_ADDRESS, address1: body.address1 }),
    );
    await user.click(save);
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(api.createCustomerAddress).toHaveBeenLastCalledWith({
      params: { storeId: IDS.store, customerId: CUSTOMER.id },
      body: expect.objectContaining({
        address1: 'Hauptstr. 1',
        countryCode: 'DE',
        isDefault: false,
      }) as unknown,
    });
    // Another address may be the default now: the customer is read again.
    expect(api.getCustomer).toHaveBeenCalledTimes(2);
  });

  it('are changed and deleted', async () => {
    const api = fakeApi({
      updateCustomerAddress: () => Promise.resolve(CUSTOMER_ADDRESS),
      deleteCustomerAddress: () => Promise.reject(problem(500)),
    });
    const { user } = renderAdmin(PAGE, api);
    await user.click(await screen.findByRole('button', { name: 'Edit 12 St James’s Square' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit address' });
    await user.type(within(dialog).getByLabelText('Town or city'), ' West');
    await user.click(within(dialog).getByRole('button', { name: 'Save address' }));
    expect(await screen.findByText('Address saved')).toBeTruthy();
    expect(api.updateCustomerAddress).toHaveBeenCalledWith({
      params: { storeId: IDS.store, customerId: CUSTOMER.id, addressId: CUSTOMER_ADDRESS.id },
      body: expect.objectContaining({ city: 'London West', countryCode: 'GB' }) as unknown,
    });

    const remove = async () => {
      await user.click(await screen.findByRole('button', { name: 'Delete 12 St James’s Square' }));
      const confirm = await screen.findByRole('alertdialog', { name: 'Delete this address?' });
      await user.click(within(confirm).getByRole('button', { name: 'Delete address' }));
    };
    await remove();
    expect(await screen.findByText('The address was not deleted')).toBeTruthy();
    api.deleteCustomerAddress.mockImplementation(() => Promise.resolve(undefined));
    await remove();
    expect(await screen.findByText('Address deleted')).toBeTruthy();
  });
});

describe('an address in another country (CHK-003)', { timeout: 60_000 }, () => {
  it('has that country’s fields and regions, and forgets those of the one before', async () => {
    const api = fakeApi({ createCustomerAddress: () => Promise.resolve(CUSTOMER_ADDRESS) });
    const { user } = renderAdmin(PAGE, api);
    await user.click(await screen.findByRole('button', { name: 'Add address' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add address' });
    const choose = async (name: string, option: string) => {
      await user.click(within(dialog).getByRole('combobox', { name }));
      await user.click(await screen.findByRole('option', { name: option }));
    };
    expect(within(dialog).queryByRole('combobox', { name: 'State' })).toBeNull();
    await choose('Country', 'United States');
    await user.type(within(dialog).getByLabelText('Address'), '1 Main St');
    await user.type(within(dialog).getByLabelText('City'), 'Cupertino');
    await user.type(within(dialog).getByLabelText('ZIP code'), '95014');
    const save = within(dialog).getByRole('button', { name: 'Save address' });
    await user.click(save);
    expect(await within(dialog).findByText('Choose one of the list.')).toBeTruthy();
    await choose('State', 'California');

    // The Emirates name neither a city nor a postal code, and need an emirate.
    await choose('Country', 'United Arab Emirates');
    expect(within(dialog).queryByLabelText('ZIP code')).toBeNull();
    await choose('Emirate', 'Dubai');
    await user.click(save);
    expect(await screen.findByText('Address saved')).toBeTruthy();
    expect(api.createCustomerAddress).toHaveBeenLastCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({
          countryCode: 'AE',
          regionCode: 'DU',
          city: '',
          postalCode: '',
        }) as unknown,
      }),
    );
  });
});

describe('Settings → Customer accounts (IDN-013)', () => {
  const SETTINGS = `/stores/${IDS.store}/settings/customer-accounts`;

  it('turns accounts off, at the version there is once it changed meanwhile', async () => {
    const api = fakeApi({
      updateCustomerAccountsSettings: () =>
        Promise.reject(problem(412, { current: { enabled: true, version: 7 } })),
    });
    const { user } = renderAdmin(SETTINGS, api);
    await user.click(await screen.findByLabelText('Customers can sign in to an account'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText('The store’s settings changed while you were here'),
    ).toBeTruthy();

    api.updateCustomerAccountsSettings.mockImplementation(() => Promise.reject(problem(500)));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('The settings were not saved')).toBeTruthy();

    api.updateCustomerAccountsSettings.mockImplementation(({ body }) =>
      Promise.resolve({ enabled: body.enabled ?? true, version: 8 }),
    );
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Settings saved')).toBeTruthy();
    expect(api.updateCustomerAccountsSettings).toHaveBeenLastCalledWith({
      params: { storeId: IDS.store },
      body: { enabled: false },
      expectedVersion: 7,
    });
  });

  it('can be read by a role that cannot change it, and tried again when it fails', async () => {
    const api = fakeApi({
      getMe: readOnly,
      getCustomerAccountsSettings: () => Promise.reject(problem(422)),
    });
    const { user } = renderAdmin(SETTINGS, api);
    const retry = await screen.findByRole('button', { name: 'Try again' });
    api.getCustomerAccountsSettings.mockImplementation(() =>
      Promise.resolve({ enabled: false, version: 1 }),
    );
    await user.click(retry);
    expect(await screen.findByText(/You can view these settings/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });
});

describe('a customer’s personal data (CUS-006)', () => {
  it('is downloaded as one file', async () => {
    const files: Blob[] = [];
    vi.stubGlobal(
      'URL',
      Object.assign(URL, {
        createObjectURL: (file: Blob) => {
          files.push(file);
          return 'blob:file';
        },
        revokeObjectURL: () => undefined,
      }),
    );
    const copy = { email: CUSTOMER.email, exportedAt: '2026-12-26T10:00:00.000Z', sections: [] };
    const api = fakeApi({ exportCustomerData: () => Promise.resolve(copy) });
    const { user } = renderAdmin(PAGE, api);

    await user.click(await screen.findByRole('button', { name: 'Download their data' }));
    expect(await screen.findByText('The data was downloaded')).toBeTruthy();
    expect(JSON.parse(await (files[0] ?? new Blob()).text())).toEqual(copy);
  });

  it('is erased once the email is typed, and the page is left', async () => {
    const api = fakeApi({ eraseCustomer: () => Promise.resolve(undefined) });
    const { router, user } = renderAdmin(PAGE, api);

    await user.click(await screen.findByRole('button', { name: 'Erase personal data' }));
    const dialog = await screen.findByRole('alertdialog');
    const confirm = within(dialog).getByRole('button', { name: 'Erase personal data' });
    expect(confirm).toHaveProperty('disabled', true);
    await user.type(within(dialog).getByRole('textbox'), CUSTOMER.email);
    await user.click(confirm);

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(CUSTOMERS);
    });
    expect(api.eraseCustomer).toHaveBeenCalledWith({
      params: { storeId: IDS.store, customerId: CUSTOMER.id },
    });
  });

  it('says why it cannot be erased yet', async () => {
    const api = fakeApi({
      eraseCustomer: () =>
        Promise.reject(problem(409, { code: 'conflict', meta: { reason: 'open_orders' } })),
    });
    const { user } = renderAdmin(PAGE, api);
    await user.click(await screen.findByRole('button', { name: 'Erase personal data' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.type(within(dialog).getByRole('textbox'), CUSTOMER.email);
    await user.click(within(dialog).getByRole('button', { name: 'Erase personal data' }));
    expect(await screen.findByText(/An order of theirs is not finished/)).toBeTruthy();
  });

  it('is not offered to staff who may do neither', async () => {
    renderAdmin(PAGE, fakeApi({ getMe: readOnly }));
    await screen.findByRole('heading', { name: 'Ada Byron' });
    expect(screen.queryByText('Personal data')).toBeNull();
  });
});
