import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  analystMe,
  CUSTOMER,
  fakeApi,
  IDS,
  ORDER,
  problem,
  storeOfMe,
} from '../../test/fake-api.ts';
import { renderAdmin } from '../../test/render.tsx';
import { setAppearance, startAppearance } from './appearance.ts';
import { currentEntry, visibleNavigation } from './navigation.ts';

const HOME = `/stores/${IDS.store}`;
const NO_PAGE = { nextCursor: null, hasMore: false };

const theme = () => document.documentElement.dataset.theme;

afterEach(() => {
  setAppearance('light');
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('the navigation (UX §3)', () => {
  it('opens the section being worked in, and another beside it on request', async () => {
    const { user } = renderAdmin(`${HOME}/products`);
    await screen.findByRole('heading', { level: 1, name: 'Products' });
    const navigation = screen.getByRole('navigation', { name: 'Main' });
    expect(within(navigation).getByRole('link', { name: 'Collections' })).toBeTruthy();
    expect(within(navigation).queryByRole('link', { name: 'Payments' })).toBeNull();

    const settings = within(navigation).getByRole('button', { name: 'Pages of Settings' });
    expect(settings.getAttribute('aria-expanded')).toBe('false');
    await user.click(settings);
    expect(settings.getAttribute('aria-expanded')).toBe('true');
    expect(within(navigation).getByRole('link', { name: 'Payments' })).toBeTruthy();
    expect(within(navigation).getByRole('link', { name: 'Collections' })).toBeTruthy();

    await user.click(within(navigation).getByRole('button', { name: 'Pages of Products' }));
    expect(within(navigation).queryByRole('link', { name: 'Collections' })).toBeNull();
  });

  it('knows which entry a page belongs to', () => {
    const entries = visibleNavigation(storeOfMe());
    const at = (path: string) => currentEntry(entries, IDS.store, `${HOME}${path}`);
    expect(at('')).toBe('/stores/$storeId');
    expect(at('/orders')).toBe('/stores/$storeId/orders');
    expect(at('/orders/ord_1')).toBe('/stores/$storeId/orders');
    expect(at('/orders/drafts/dft_1')).toBe('/stores/$storeId/orders/drafts');
    expect(at('/settings/payments')).toBe('/stores/$storeId/settings/payments');
    // An address that only begins alike is another page.
    expect(at('/orders-of-old')).toBeNull();
  });
});

describe('the appearance (UX §9)', () => {
  it('turns dark from the user menu, and is kept in the browser', async () => {
    const { user } = renderAdmin(HOME);
    await user.click(await screen.findByRole('button', { name: 'Account of Ada Lovelace' }));
    const dark = await screen.findByRole('menuitemradio', { name: 'Dark' });
    expect(screen.getByRole('menuitemradio', { name: 'Light' }).ariaChecked).toBe('true');
    await user.click(dark);

    expect(theme()).toBe('dark');
    expect(screen.getByRole('menuitemradio', { name: 'Dark' }).ariaChecked).toBe('true');
    setAppearance('light');
    localStorage.setItem('sb.admin.appearance', 'dark');
    startAppearance();
    expect(theme()).toBe('dark');
  });

  it('follows the device when asked to, also when it changes', () => {
    let isDark = true;
    let changed: () => void = () => undefined;
    vi.stubGlobal('matchMedia', () => ({
      get matches() {
        return isDark;
      },
      addEventListener: (_type: string, listener: () => void) => {
        changed = listener;
      },
    }));
    localStorage.setItem('sb.admin.appearance', 'system');
    startAppearance();
    expect(theme()).toBe('dark');
    isDark = false;
    changed();
    expect(theme()).toBe('light');
  });

  it('is light without a choice, or with one nobody can read', () => {
    localStorage.setItem('sb.admin.appearance', 'sepia');
    startAppearance();
    expect(theme()).toBe('light');
  });
});

describe('the search (UX §6.1)', () => {
  const open = async (user: ReturnType<typeof renderAdmin>['user']) => {
    await screen.findByRole('heading', { level: 1, name: 'Home' });
    await user.keyboard('{Control>}k{/Control}');
    return screen.findByRole('combobox', { name: 'Search pages, products, orders and customers' });
  };

  it('opens by Ctrl K, and goes to a page by its name', async () => {
    const { router, user } = renderAdmin(HOME);
    const field = await open(user);
    expect(document.activeElement).toBe(field);
    expect(screen.getByRole('option', { name: 'Create order' })).toBeTruthy();

    await user.type(field, 'taxes{Enter}');
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`${HOME}/settings/taxes`);
    });
    expect(screen.queryByRole('combobox', { name: /^Search pages/u })).toBeNull();
  });

  it('finds products, orders and customers, and moves through them by the arrows', async () => {
    const { api, router, user } = renderAdmin(HOME);
    const field = await open(user);
    await user.type(field, 'ada');

    const orders = await screen.findByRole('group', { name: 'Orders' });
    const order = within(orders).getByRole('option', { name: /#1001/u });
    expect(screen.getByRole('group', { name: 'Customers' })).toBeTruthy();
    const marked = () => document.getElementById(field.getAttribute('aria-activedescendant') ?? '');
    const first = marked();
    expect(first?.textContent).toContain('Brass desk lamp');
    await user.keyboard('{ArrowUp}{ArrowDown}');
    expect(marked()).toBe(first);
    while (marked() !== order) await user.keyboard('{ArrowDown}');
    await user.keyboard('{Enter}');

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`${HOME}/orders/${ORDER.id}`);
    });
    expect(api.listCustomers).toHaveBeenCalledWith(
      expect.objectContaining({ query: expect.objectContaining({ q: 'ada' }) as unknown }),
      expect.anything(),
    );
  });

  it('opens what is clicked, and says when nothing is found', async () => {
    const nothing = () => Promise.resolve({ data: [], page: NO_PAGE });
    const api = fakeApi({ listProducts: nothing, listOrders: nothing });
    const { router, user } = renderAdmin(HOME, api);
    const field = await open(user);
    await user.type(field, 'byron');
    await user.click(await screen.findByRole('option', { name: /Ada Byron/u }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`${HOME}/customers/${CUSTOMER.id}`);
    });

    api.listCustomers.mockImplementation(nothing);
    await user.click(screen.getByRole('button', { name: 'Search' }));
    await user.type(await screen.findByRole('combobox', { name: /^Search pages/u }), 'zzz');
    expect(await screen.findByText('Nothing found for “zzz”')).toBeTruthy();
  });

  it('offers only what the role may do', async () => {
    const { user } = renderAdmin(HOME, fakeApi({ getMe: () => Promise.resolve(analystMe()) }));
    await open(user);
    expect(screen.queryByRole('option', { name: 'Create order' })).toBeNull();
    expect(screen.getByRole('option', { name: 'Orders' })).toBeTruthy();
  });
});

describe('recent orders on Home', () => {
  it('lists the newest open orders, each leading to its page', async () => {
    const { api } = renderAdmin(HOME);
    const recent = await screen.findByRole('region', { name: 'Recent orders' });
    const order = await within(recent).findByRole('link', { name: /#1001/u });
    expect(order.getAttribute('href')).toBe(`${HOME}/orders/${ORDER.id}`);
    expect(api.listOrders).toHaveBeenCalledWith(
      { params: { storeId: IDS.store }, query: { limit: 5, status: 'open' } },
      expect.anything(),
    );
  });

  it('says that there are none yet, or that they could not be loaded', async () => {
    renderAdmin(HOME, fakeApi({ listOrders: () => Promise.resolve({ data: [], page: NO_PAGE }) }));
    expect(
      await screen.findByText('Orders appear here as soon as the first one is placed.'),
    ).toBeTruthy();
  });

  it('leaves the rest of Home standing when they fail', async () => {
    renderAdmin(HOME, fakeApi({ listOrders: () => Promise.reject(problem(403)) }));
    expect(await screen.findByText('The recent orders could not be loaded.')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Home' })).toBeTruthy();
  });
});
