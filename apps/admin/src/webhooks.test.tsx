import { WEBHOOK_TOPIC_NAMES } from '@sb/contracts';
import { MESSAGES } from '@sb/i18n';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { analystMe, fakeApi, IDS, me, problem, storeOfMe } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';
import type { Webhook, WebhookDelivery } from './api.ts';

const PAGE = `/stores/${IDS.store}/settings/webhooks`;
const SECRET = `whsec_${'x'.repeat(43)}`;

const webhook = (changes: Partial<Webhook> = {}): Webhook => ({
  id: 'wh_01h455vb4pex5vsknk084sn02q',
  name: 'Accounting',
  url: 'https://erp.example.com/hooks',
  topics: ['order.placed'],
  enabled: true,
  disabledReason: null,
  failingSince: null,
  lastDeliveredAt: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  ...changes,
});

const delivery = (changes: Partial<WebhookDelivery> = {}): WebhookDelivery => ({
  id: 'whd_01h455vb4pex5vsknk084sn02q',
  eventId: 'evt_01h455vb4pex5vsknk084sn02q',
  topic: 'order.placed',
  status: 'failed',
  attempts: 13,
  responseStatus: 500,
  failure: 'status',
  durationMs: 1_200,
  replayOf: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  lastAttemptAt: '2026-12-03T10:00:00.000Z',
  nextAttemptAt: null,
  ...changes,
});

const allowed = (hasAccess = true, changes: Parameters<typeof storeOfMe>[0] = {}) =>
  me({
    stores: [
      storeOfMe({
        entitlements: { ...storeOfMe().entitlements, 'api.access': hasAccess },
        ...changes,
      }),
    ],
  });

const withWebhooks = (webhooks: Webhook[], overrides: Parameters<typeof fakeApi>[0] = {}) =>
  fakeApi({
    getMe: () => Promise.resolve(allowed()),
    listWebhooks: () => Promise.resolve({ data: webhooks }),
    ...overrides,
  });

describe('Settings → Webhooks (API-005; P8-WP2)', () => {
  it('has a name for every topic', () => {
    for (const { admin } of Object.values(MESSAGES)) {
      expect(Object.keys(admin.webhooks.topicNames)).toHaveLength(WEBHOOK_TOPIC_NAMES.length);
    }
  });

  it('creates a webhook with what was chosen, and shows its secret once', async () => {
    const api = withWebhooks([], {
      createWebhook: () => Promise.resolve({ webhook: webhook(), secret: SECRET }),
    });
    const { user } = renderAdmin(PAGE, api);
    expect(await screen.findByText('No webhooks yet')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Create webhook' }));

    const dialog = await screen.findByRole('dialog', { name: 'Create webhook' });
    const create = within(dialog).getByRole('button', { name: 'Create webhook' });
    await user.click(create);
    expect(await within(dialog).findByText('Choose at least one event.')).toBeTruthy();
    expect(api.createWebhook).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText('Name'), 'Accounting');
    await user.type(within(dialog).getByLabelText('Address'), 'https://erp.example.com/hooks');
    await user.click(within(dialog).getByRole('checkbox', { name: 'Order placed' }));
    await user.click(create);

    const shown = await screen.findByRole('dialog', { name: 'Secret of Accounting' });
    expect(within(shown).getByLabelText<HTMLInputElement>('Secret').value).toBe(SECRET);
    expect(within(shown).getByText(/checks with it that a request comes from us/)).toBeTruthy();
    expect(api.createWebhook.mock.lastCall?.[0].body).toEqual({
      name: 'Accounting',
      url: 'https://erp.example.com/hooks',
      topics: ['order.placed'],
    });
  });

  it('says what is wrong with an address, and offers only what its maker may see', async () => {
    const limited = allowed(true, {
      permissions: storeOfMe().permissions.filter((each) => !each.startsWith('orders:')),
    });
    const api = withWebhooks([webhook()], {
      getMe: () => Promise.resolve(limited),
      updateWebhook: () =>
        Promise.reject(
          problem(422, {
            code: 'validation_error',
            errors: [{ path: 'url', code: 'invalid_url', message: 'No.' }],
          }),
        ),
    });
    const { user } = renderAdmin(PAGE, api);
    await user.click(await screen.findByRole('button', { name: 'Edit Accounting' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Accounting' });
    const box = (name: string) => within(dialog).getByRole<HTMLInputElement>('checkbox', { name });
    expect(box('Order placed').disabled).toBe(false);
    expect(box('Order paid').disabled).toBe(true);

    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText(/without a port, user name or password/)).toBeTruthy();
    // Said once, at its field.
    expect(within(dialog).queryByText(/^Something went wrong/)).toBeNull();
  });

  it('switches a webhook that was given up on again', async () => {
    const off = webhook({
      enabled: false,
      disabledReason: 'failing',
      failingSince: '2026-12-01T10:00:00.000Z',
    });
    const api = withWebhooks([off], { updateWebhook: () => Promise.resolve(webhook()) });
    const { user } = renderAdmin(PAGE, api);
    expect(await screen.findByText('Off: nothing arrived for a week')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Switch on Accounting' }));

    expect(await screen.findByText('Webhook switched on')).toBeTruthy();
    expect(api.updateWebhook.mock.lastCall?.[0].body).toEqual({ enabled: true });
  });

  it('asks before it makes a new secret or deletes', async () => {
    const api = withWebhooks([webhook()], {
      rotateWebhookSecret: () => Promise.resolve({ webhook: webhook(), secret: SECRET }),
      deleteWebhook: () => Promise.reject(problem(404, { code: 'not_found' })),
    });
    const { user } = renderAdmin(PAGE, api);
    await user.click(await screen.findByRole('button', { name: 'New secret for Accounting' }));
    const asked = await screen.findByRole('alertdialog', {
      name: 'Make a new secret for Accounting?',
    });
    await user.click(within(asked).getByRole('button', { name: 'New secret' }));
    const shown = await screen.findByRole('dialog', { name: 'Secret of Accounting' });
    expect(within(shown).getByDisplayValue(SECRET)).toBeTruthy();
    await user.click(within(shown).getByRole('button', { name: 'Done' }));

    await user.click(await screen.findByRole('button', { name: 'Delete Accounting' }));
    const deleting = await screen.findByRole('alertdialog', { name: 'Delete Accounting?' });
    await user.click(within(deleting).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('The webhook was not deleted')).toBeTruthy();
  });

  it('shows what was sent, and sends it again', async () => {
    const api = withWebhooks([webhook()], {
      listWebhookDeliveries: () =>
        Promise.resolve({ data: [delivery()], page: { nextCursor: null, hasMore: false } }),
      getWebhookDelivery: () => Promise.resolve({ ...delivery(), payload: '{"id":"evt_1"}' }),
      replayWebhookDelivery: () =>
        Promise.resolve(delivery({ status: 'queued', attempts: 0, responseStatus: null })),
      testWebhook: () => Promise.reject(problem(409, { code: 'conflict' })),
    });
    const { user } = renderAdmin(PAGE, api);
    await user.click(await screen.findByRole('button', { name: 'Deliveries to Accounting' }));
    const dialog = await screen.findByRole('dialog', { name: 'Deliveries to Accounting' });
    expect(await within(dialog).findByText(/Answered 500 in 1,200 ms · 13 attempts/)).toBeTruthy();

    await user.click(within(dialog).getByRole('button', { name: /^Show the content of Order/ }));
    const content = await within(dialog).findByRole('region', { name: 'Content' });
    expect(content.textContent).toBe('{\n  "id": "evt_1"\n}');

    await user.click(within(dialog).getByRole('button', { name: /^Send Order placed from/ }));
    await waitFor(() => {
      expect(api.replayWebhookDelivery).toHaveBeenCalledTimes(1);
    });
    await user.click(within(dialog).getByRole('button', { name: 'Send a test' }));
    expect(await screen.findByText('The test was not sent')).toBeTruthy();

    await user.click(within(dialog).getByRole('combobox', { name: 'Show' }));
    await user.click(await screen.findByRole('option', { name: 'Failed' }));
    await waitFor(() => {
      expect(api.listWebhookDeliveries.mock.lastCall?.[0].query).toEqual({ status: 'failed' });
    });
  });

  it('says when the plan has no API access', async () => {
    renderAdmin(PAGE, withWebhooks([webhook()], { getMe: () => Promise.resolve(allowed(false)) }));
    expect(await screen.findByText('Your plan does not include API access')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Create webhook' })).toBeNull();
    expect(await screen.findByRole('button', { name: 'Delete Accounting' })).toBeTruthy();
  });

  it('is not for a role without the permission', async () => {
    const api = fakeApi({ getMe: () => Promise.resolve(analystMe()) });
    renderAdmin(PAGE, api);
    await screen.findByRole('heading', { level: 1 });
    expect(api.listWebhooks).not.toHaveBeenCalled();
  });
});
