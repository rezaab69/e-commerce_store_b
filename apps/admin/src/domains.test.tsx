// Online store → Domains (P5.7.6; DOM-002 to DOM-004).
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { DOMAIN, FREE_DOMAIN, fakeApi, IDS, me, problem, storeOfMe } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';

const PATH = `/stores/${IDS.store}/online-store/domains`;
const READY = { ...DOMAIN, status: 'verified', certificate: 'active', problem: null } as const;
const listing = (...data: (typeof DOMAIN)[]) => ({
  listDomains: () => Promise.resolve({ data: [FREE_DOMAIN, ...data] }),
});

const card = (hostname: string) => screen.findByRole('article', { name: hostname });

describe('Online store → Domains', () => {
  it('shows the records to create until they are found, and copies them', async () => {
    const api = fakeApi({ ...listing(DOMAIN), verifyDomain: () => Promise.resolve(DOMAIN) });
    const { user } = renderAdmin(PATH, api);
    const free = await card(FREE_DOMAIN.hostname);
    expect(within(free).getByText('Primary')).toBeTruthy();
    expect(within(free).queryByRole('button')).toBeNull();
    const own = await card(DOMAIN.hostname);
    expect(within(own).getByText('Waiting')).toBeTruthy();
    expect(within(own).getByText('The TXT record was not found')).toBeTruthy();
    expect(within(own).getByText('storebuilder-verification=secret')).toBeTruthy();
    expect(within(own).getByText('203.0.113.7')).toBeTruthy();
    await user.click(within(own).getByRole('button', { name: 'Copy the value of the TXT record' }));
    expect(await navigator.clipboard.readText()).toBe('storebuilder-verification=secret');
    await user.click(within(own).getByRole('button', { name: 'Look again now' }));
    await waitFor(() => {
      expect(api.verifyDomain).toHaveBeenCalledWith({
        params: { storeId: IDS.store, domainId: DOMAIN.id },
      });
    });
  });

  it('adds a domain, and says in words why one is refused', async () => {
    const api = fakeApi({
      ...listing(),
      createDomain: ({ body }) =>
        body.hostname === 'taken.com'
          ? Promise.reject(
              problem(409, {
                code: 'conflict',
                errors: [{ path: 'hostname', code: 'taken', message: 'Taken.' }],
              }),
            )
          : Promise.resolve(DOMAIN),
    });
    const { user } = renderAdmin(PATH, api);
    const field = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Domain' });
    await user.click(screen.getByRole('button', { name: 'Add domain' }));
    expect(screen.getByText('Enter a domain name, such as www.brand.com.')).toBeTruthy();
    await user.type(field, 'taken.com');
    await user.click(screen.getByRole('button', { name: 'Add domain' }));
    expect(await screen.findByText(/connected to another store/)).toBeTruthy();
    await user.clear(field);
    await user.type(field, 'www.brand.com');
    await user.click(screen.getByRole('button', { name: 'Add domain' }));
    await waitFor(() => {
      expect(field.value).toBe('');
    });
  });

  it('makes one that is ready primary, and removes it after asking', async () => {
    const api = fakeApi({
      ...listing(READY),
      makeDomainPrimary: () => Promise.resolve({ ...READY, isPrimary: true }),
      deleteDomain: () => Promise.resolve(undefined),
    });
    const { user } = renderAdmin(PATH, api);
    const own = await card(DOMAIN.hostname);
    expect(within(own).queryByText('storebuilder-verification=secret')).toBeNull();
    await user.click(within(own).getByRole('button', { name: 'Make primary' }));
    expect(await screen.findByText('Your store is now at www.brand.com')).toBeTruthy();
    await user.click(within(own).getByRole('button', { name: 'Remove www.brand.com' }));
    const asking = await screen.findByRole('alertdialog');
    await user.click(within(asking).getByRole('button', { name: 'Remove domain' }));
    await waitFor(() => {
      expect(api.deleteDomain).toHaveBeenCalled();
    });
  });

  it('is for roles that manage domains, and plans that have them', async () => {
    const without = { ...storeOfMe().entitlements, 'domains.custom': false };
    const api = fakeApi({
      ...listing(),
      getMe: () => Promise.resolve(me({ stores: [storeOfMe({ entitlements: without })] })),
    });
    renderAdmin(PATH, api);
    expect(await screen.findByText('Your plan does not include your own domain')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add domain' })).toBeNull();
  });
});
