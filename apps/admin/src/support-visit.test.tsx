// A visit of platform staff to a store's admin (P7.4.4; PLT-002).
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { fakeApi, IDS, me, problem } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';

const visit = (elevated: boolean) =>
  me({
    organizations: [],
    support: { storeId: IDS.store, elevated, expiresAt: '2026-12-26T12:30:00.000Z' },
  });

describe('a support visit', () => {
  it('opens the store with the code of the link, once, and takes it out of the address', async () => {
    const api = fakeApi({
      enterSupportSession: () => Promise.resolve({ storeId: IDS.store }),
      getMe: () => Promise.resolve(visit(false)),
    });
    const { router } = renderAdmin('/support#one-use-code', api);

    const banner = await screen.findByRole('region', { name: 'Support visit' });

    expect(banner.textContent).toContain('You can look, but not change anything.');
    expect(api.enterSupportSession).toHaveBeenCalledTimes(1);
    expect(api.enterSupportSession.mock.lastCall?.[0]).toEqual({ body: { code: 'one-use-code' } });
    expect(router.state.location.pathname).toBe(`/stores/${IDS.store}`);
    expect(router.state.location.hash).toBe('');
  });

  it('says when it may change something, and ends', async () => {
    const api = fakeApi({ getMe: () => Promise.resolve(visit(true)) });
    const { router, user } = renderAdmin(`/stores/${IDS.store}`, api);
    const banner = await screen.findByRole('region', { name: 'Support visit' });
    expect(banner.textContent).toContain('You can change things.');
    // The account is not what the visit opens.
    await user.click(screen.getByRole('button', { name: /^Account of/ }));
    expect(screen.queryByRole('menuitem', { name: 'Account security' })).toBeNull();
    await user.keyboard('{Escape}');

    await user.click(within(banner).getByRole('button', { name: 'End the visit' }));

    await screen.findByRole('heading', { name: 'The visit has ended' });
    expect(api.signOut).toHaveBeenCalledTimes(1);
    expect(router.state.location.pathname).toBe('/support');
  });

  it('explains a link that was used already', async () => {
    renderAdmin(
      '/support#used',
      fakeApi({ enterSupportSession: () => Promise.reject(problem(401)) }),
    );
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('works once and for one minute');
    });
  });
});
