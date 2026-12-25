import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { fakeApi, IDS, me, problem, storeOfMe } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';

const PAGE = `/stores/${IDS.store}/settings/tracking`;
const GA = 'Google Analytics measurement ID';
const SETTINGS = {
  consent: 'where_required',
  googleAnalyticsId: '',
  metaPixelId: '',
  tagManagerId: '',
} as const;

describe('Settings → Tracking & consent (SFR-011, SFR-012, P6.5.5)', () => {
  it('connects a service by its ID, and says why one is refused', async () => {
    const api = fakeApi({
      updateTrackingSettings: () =>
        Promise.reject(
          problem(422, {
            errors: [{ path: 'googleAnalyticsId', code: 'invalid_format', message: 'No' }],
          }),
        ),
    });
    const { user } = renderAdmin(PAGE, api);
    await user.type(await screen.findByLabelText(GA), 'UA-1');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/Enter an ID such as G-ABC1234567/)).toBeTruthy();

    api.updateTrackingSettings.mockResolvedValue({ ...SETTINGS, version: 2 });
    await user.clear(screen.getByLabelText(GA));
    await user.type(screen.getByLabelText(GA), 'G-ABC1234567');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Settings saved')).toBeTruthy();
    expect(api.updateTrackingSettings).toHaveBeenLastCalledWith({
      params: { storeId: IDS.store },
      body: { ...SETTINGS, googleAnalyticsId: 'G-ABC1234567' },
      expectedVersion: 1,
    });
  });

  it('keeps what was typed when another group of settings was saved meanwhile', async () => {
    const api = fakeApi({
      updateTrackingSettings: () =>
        Promise.reject(
          problem(412, { code: 'version_conflict', current: { ...SETTINGS, version: 7 } }),
        ),
    });
    const { user } = renderAdmin(PAGE, api);
    await user.type(await screen.findByLabelText('Meta pixel ID'), '123456789');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/settings changed while you were here/)).toBeTruthy();
    api.updateTrackingSettings.mockResolvedValue({ ...SETTINGS, version: 8 });
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(api.updateTrackingSettings).toHaveBeenLastCalledWith(
        expect.objectContaining({
          expectedVersion: 7,
          body: { ...SETTINGS, metaPixelId: '123456789' },
        }),
      );
    });
  });

  it('is read-only without access to settings', async () => {
    const store = storeOfMe();
    const permissions = store.permissions.filter((each) => each !== 'settings:write');
    const api = fakeApi({
      getMe: () => Promise.resolve(me({ stores: [{ ...store, permissions }] })),
    });
    renderAdmin(PAGE, api);
    expect(await screen.findByText(/You can view these settings/)).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>(GA).matches(':disabled')).toBe(true);
    expect(screen.queryByRole('button', { name: /Turn on/ })).toBeNull();
  });
});

describe('product feeds (MKT-002, P6.5.4)', () => {
  it('are turned on, and say what they hold', async () => {
    const feed = {
      channel: 'google',
      enabled: false,
      url: 'https://northwind.example.com/feeds/google.xml',
      generatedAt: null,
      items: 0,
      skipped: 0,
      failedAt: null,
    } as const;
    const made = {
      ...feed,
      enabled: true,
      generatedAt: '2026-12-25T10:00:00.000Z',
      items: 12,
      skipped: 1,
      failedAt: '2026-12-25T16:00:00.000Z',
    };
    const api = fakeApi({ listProductFeeds: () => Promise.resolve({ data: [feed] }) });
    api.updateProductFeed.mockImplementation(() => {
      api.listProductFeeds.mockResolvedValue({ data: [made] });
      return Promise.resolve(made);
    });
    const { user } = renderAdmin(PAGE, api);
    await user.click(await screen.findByRole('button', { name: 'Turn on Google Merchant Center' }));
    const row = screen.getByRole('region', { name: 'Product feeds' });
    expect(await within(row).findByLabelText<HTMLInputElement>('Feed address')).toHaveProperty(
      'value',
      feed.url,
    );
    expect(within(row).getByText(/12 items, made .* 1 item was left out/)).toBeTruthy();
    expect(within(row).getByText(/last attempt to make the feed failed/)).toBeTruthy();
    expect(api.updateProductFeed).toHaveBeenCalledWith({
      params: { storeId: IDS.store, channel: 'google' },
      body: { enabled: true },
    });
  });
});
