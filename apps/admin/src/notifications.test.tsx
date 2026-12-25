import type { Permission } from '@sb/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
  EMAIL_MESSAGE,
  fakeApi,
  IDS,
  me,
  NOTIFICATION_SETTINGS,
  problem,
  storeOfMe,
} from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';

const PATH = `/stores/${IDS.store}/settings/notifications`;
const withPermissions = (...permissions: Permission[]) =>
  Promise.resolve(me({ stores: [storeOfMe({ permissions })] }));

const PREVIEW = {
  type: 'order_confirmation',
  from: 'Northwind',
  replyTo: 'hello@example.com',
  subject: 'Order #1001 confirmed',
  html: '<!doctype html><p>Thank you</p>',
  text: 'Thank you',
} as const;

describe('Settings → Notifications (NTF-001)', () => {
  it('previews an email in a frame without scripts, and sends a test', async () => {
    const api = fakeApi({
      previewNotification: () => Promise.resolve(PREVIEW),
      sendTestNotification: () =>
        Promise.resolve({ ...EMAIL_MESSAGE, test: true, to: 'owner@example.com' }),
    });
    const { user } = renderAdmin(PATH, api);
    await user.click(await screen.findByRole('button', { name: 'Preview: Order confirmation' }));
    const dialog = await screen.findByRole('dialog', { name: 'Order confirmation' });
    expect(await within(dialog).findByText('Order #1001 confirmed')).toBeTruthy();
    const frame = within(dialog).getByTitle('The email');
    expect(frame.getAttribute('sandbox')).toBe('');
    expect(frame.getAttribute('srcdoc')).toBe(PREVIEW.html);
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));

    await user.click(screen.getByRole('button', { name: 'Send test: New order' }));
    expect(await screen.findByText('The test is on its way to owner@example.com')).toBeTruthy();
    expect(api.sendTestNotification).toHaveBeenCalledWith({
      params: { storeId: IDS.store, type: 'staff_new_order' },
    });

    api.sendTestNotification.mockImplementation(() => Promise.reject(problem(429)));
    await user.click(screen.getByRole('button', { name: 'Send test: New order' }));
    expect(await screen.findByText('The test was not sent')).toBeTruthy();
  });

  it('saves the sender’s name, after a change made meanwhile', async () => {
    const api = fakeApi({
      updateNotificationSettings: () =>
        Promise.reject(problem(412, { current: { ...NOTIFICATION_SETTINGS, version: 7 } })),
    });
    const { user } = renderAdmin(PATH, api);
    await user.type(await screen.findByLabelText('Sender name'), 'The lamps');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText('The store’s settings changed while you were here'),
    ).toBeTruthy();

    api.updateNotificationSettings.mockImplementation(() => Promise.reject(problem(500)));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('The settings were not saved')).toBeTruthy();

    api.updateNotificationSettings.mockImplementation(() =>
      Promise.resolve({ ...NOTIFICATION_SETTINGS, senderName: 'The lamps', version: 8 }),
    );
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Settings saved')).toBeTruthy();
    expect(api.updateNotificationSettings).toHaveBeenLastCalledWith({
      params: { storeId: IDS.store },
      body: { senderName: 'The lamps' },
      expectedVersion: 7,
    });
  });

  it('lets whoever sees orders choose, and see what was sent, without the settings', async () => {
    const api = fakeApi({
      getMe: () => withPermissions('store:read', 'orders:read'),
      getNotificationPreferences: () => Promise.resolve({ newOrder: false, lowStock: false }),
      updateNotificationPreferences: () => Promise.reject(problem(500)),
      listEmailMessages: () =>
        Promise.resolve({
          data: [
            { ...EMAIL_MESSAGE, status: 'bounced', error: '550 no such user' },
            {
              ...EMAIL_MESSAGE,
              id: 'msg_01h455vb4pex5vsknk084sn03q',
              test: true,
              orderId: null,
              subject: null,
              status: 'queued',
            },
          ],
          page: { nextCursor: 'next', hasMore: true },
        }),
    });
    const { user } = renderAdmin(PATH, api);
    const choice = await screen.findByLabelText<HTMLInputElement>('Email me about new orders');
    await user.click(choice);
    expect(await screen.findByText('Your choice was not saved')).toBeTruthy();
    expect(choice.checked).toBe(false);
    api.updateNotificationPreferences.mockImplementation(() =>
      Promise.resolve({ newOrder: true, lowStock: false }),
    );
    await user.click(choice);
    expect(await screen.findByText('Your choice is saved')).toBeTruthy();
    expect(choice.checked).toBe(true);

    expect(await screen.findByText('Came back')).toBeTruthy();
    expect(screen.getByText('550 no such user')).toBeTruthy();
    expect(screen.getAllByRole('link', { name: 'View order' })).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => {
      expect(api.listEmailMessages).toHaveBeenLastCalledWith(
        { params: { storeId: IDS.store }, query: { limit: 25, cursor: 'next' } },
        expect.anything(),
      );
    });
    await user.click(screen.getByRole('button', { name: 'Previous page' }));
    expect(screen.queryByLabelText('Sender name')).toBeNull();
    expect(screen.queryByText('Emails')).toBeNull();
  });

  it('shows the settings to a role that cannot change them, and tries again', async () => {
    const api = fakeApi({
      getMe: () => withPermissions('store:read', 'settings:read'),
      getNotificationSettings: () => Promise.reject(problem(422)),
      listNotificationTemplates: () => Promise.reject(problem(422)),
      previewNotification: () => Promise.reject(problem(422)),
    });
    const { user } = renderAdmin(PATH, api);
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(2);
    });
    const all = fakeApi();
    api.getNotificationSettings.mockImplementation(all.getNotificationSettings);
    api.listNotificationTemplates.mockImplementation(all.listNotificationTemplates);
    for (const retry of screen.getAllByRole('button', { name: 'Try again' })) {
      await user.click(retry);
    }
    expect(await screen.findByText(/You can view these settings/)).toBeTruthy();
    await user.click(await screen.findByRole('button', { name: 'Preview: Order confirmation' }));
    expect(await screen.findByText('The preview could not be loaded')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Send test/ })).toBeNull();
    expect(screen.queryByText('Sent emails')).toBeNull();
  });

  it('says when nothing was sent, or the choice cannot be read', async () => {
    const api = fakeApi({
      listEmailMessages: () =>
        Promise.resolve({ data: [], page: { nextCursor: null, hasMore: false } }),
      getNotificationPreferences: () => Promise.reject(problem(422)),
    });
    renderAdmin(PATH, api);
    expect(await screen.findByText('No email was sent yet.')).toBeTruthy();
    expect(await screen.findByText('The notifications could not be loaded')).toBeTruthy();
  });

  it('refuses a role that sees neither settings nor orders', async () => {
    renderAdmin(PATH, fakeApi({ getMe: () => withPermissions('store:read') }));
    expect(await screen.findByText('You don’t have access to this page')).toBeTruthy();
    expect(screen.queryByText('Notifications')).toBeNull();
  });
});
