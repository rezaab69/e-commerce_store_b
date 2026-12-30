import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ENTITLEMENTS, fakeApi, IDS, me, problem, STORE, storeOfMe } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';

const NEW_STORE = `store_01h455vb4pex5vsknk084sn09q`;

/** An owner whose plan allows more stores. */
function roomyMe() {
  return me({ stores: [storeOfMe({ entitlements: { ...ENTITLEMENTS, 'stores.max': 3 } })] });
}

async function fillWizard(user: ReturnType<typeof renderAdmin>['user']): Promise<void> {
  await user.type(await screen.findByLabelText('Store name'), 'Contoso Candles');
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  const handle = await screen.findByLabelText('Store address');
  expect((handle as HTMLInputElement).value).toBe('contoso-candles');
  expect(screen.getByText('Your store will be at contoso-candles.stores.localhost')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.click(await screen.findByRole('combobox', { name: 'Country' }));
  await user.click(await screen.findByRole('option', { name: 'Germany' }));
  // The country suggests its currency.
  expect(screen.getByRole('combobox', { name: 'Currency' }).textContent).toContain('EUR');
  await user.click(screen.getByRole('combobox', { name: 'Time zone' }));
  await user.click(await screen.findByRole('option', { name: 'Europe/Berlin' }));
}

// Choosing among every country and time zone renders long lists, which is slow in jsdom.
describe('the create-store wizard', { timeout: 60_000 }, () => {
  it('creates a store in three steps and opens it', async () => {
    let created = false;
    const contoso = storeOfMe({
      id: NEW_STORE,
      name: 'Contoso Candles',
      handle: 'contoso-candles',
    });
    const api = fakeApi({
      getMe: () =>
        Promise.resolve(created ? me({ stores: [...roomyMe().stores, contoso] }) : roomyMe()),
      createStore: () => {
        created = true;
        return Promise.resolve({ ...STORE, id: NEW_STORE, name: 'Contoso Candles' });
      },
    });
    const { user, router } = renderAdmin('/stores/new', api);

    expect(await screen.findByText('Step 1 of 3: Name')).toBeTruthy();
    await fillWizard(user);
    await user.click(screen.getByRole('button', { name: 'Create store' }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/stores/${NEW_STORE}/welcome`);
    });
    expect(api.createStore).toHaveBeenCalledWith({
      params: { orgId: IDS.organization },
      body: {
        name: 'Contoso Candles',
        handle: 'contoso-candles',
        countryCode: 'DE',
        currencyCode: 'EUR',
        timezone: 'Europe/Berlin',
        defaultLocale: expect.any(String) as unknown,
        isDevelopment: false,
      },
      idempotencyKey: expect.any(String) as unknown,
    });
  });

  it('creates a partner’s development store, whatever the plan’s limit (P8.3.4)', async () => {
    const api = fakeApi({
      createStore: () => Promise.resolve({ ...STORE, id: NEW_STORE, isDevelopment: true }),
    });
    const { user } = renderAdmin(`/stores/new?development=${IDS.organization}`, api);
    expect(await screen.findByRole('heading', { name: 'Create a development store' })).toBeTruthy();
    await fillWizard(user);
    await user.click(screen.getByRole('button', { name: 'Create store' }));

    await waitFor(() => {
      expect(api.createStore.mock.lastCall?.[0].body.isDevelopment).toBe(true);
    });
  });

  it('checks each step before the next', async () => {
    const { user } = renderAdmin(
      '/stores/new',
      fakeApi({ getMe: () => Promise.resolve(roomyMe()) }),
    );

    await user.click(await screen.findByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Give the store a name.')).toBeTruthy();
    expect(screen.getByText('Step 1 of 3: Name').getAttribute('aria-current')).toBe('step');

    await user.type(screen.getByLabelText('Store name'), '42');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(await screen.findByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Use at least 3 characters.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByLabelText('Store name')).toBeTruthy();
  });

  it('returns to the address when another store has it', async () => {
    const api = fakeApi({
      getMe: () => Promise.resolve(roomyMe()),
      createStore: () => Promise.reject(problem(409, { meta: { field: 'handle' } })),
    });
    const { user } = renderAdmin('/stores/new', api);

    await fillWizard(user);
    await user.click(screen.getByRole('button', { name: 'Create store' }));

    expect(
      await screen.findByText('Another store has this address. Choose another one.'),
    ).toBeTruthy();
    expect(screen.getByLabelText('Store address')).toBeTruthy();
  });

  it('explains the plan’s store limit', async () => {
    const api = fakeApi({
      createStore: () =>
        Promise.reject(problem(403, { code: 'plan_limit_exceeded', meta: { limit: 1 } })),
    });
    const { user } = renderAdmin('/stores/new', api);

    expect(
      await screen.findByText('Your organization has 1 store, the most its plan allows'),
    ).toBeTruthy();
    await fillWizard(user);
    await user.click(screen.getByRole('button', { name: 'Create store' }));
    expect(await screen.findByText('Your plan allows 1 store')).toBeTruthy();
  });

  it('tells a staff member that only organization owners and admins create stores', async () => {
    renderAdmin(
      '/stores/new',
      fakeApi({ getMe: () => Promise.resolve(me({ organizations: [] })) }),
    );

    expect(await screen.findByText('You cannot create stores')).toBeTruthy();
  });
});
