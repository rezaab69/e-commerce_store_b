import { describe, expect, it } from 'vitest';

import {
  listEmailMessages,
  NOTIFICATION_ROUTES,
  NOTIFICATION_TYPES,
  previewNotification,
  updateNotificationPreferences,
} from './notifications.ts';
import { ROUTE_CONTRACTS } from './routes.ts';

describe('the notifications contracts (P4-WP10)', () => {
  it('give the look of emails to who sees settings, and the rest to who sees orders', () => {
    expect(
      NOTIFICATION_ROUTES.map(({ operationId, method, permission }) => [
        operationId,
        method,
        permission,
      ]),
    ).toEqual([
      ['getSenderAddress', 'GET', 'settings:read'],
      ['setSenderAddress', 'PUT', 'settings:write'],
      ['checkSenderAddress', 'POST', 'settings:write'],
      ['removeSenderAddress', 'DELETE', 'settings:write'],
      ['listNotificationTemplates', 'GET', 'settings:read'],
      ['previewNotification', 'GET', 'settings:read'],
      ['previewEmailTemplate', 'POST', 'settings:read'],
      ['getEmailTemplate', 'GET', 'settings:read'],
      ['replaceEmailTemplate', 'PUT', 'settings:write'],
      ['restoreEmailTemplate', 'DELETE', 'settings:write'],
      ['sendTestNotification', 'POST', 'settings:write'],
      ['listEmailMessages', 'GET', 'orders:read'],
      ['getNotificationPreferences', 'GET', 'orders:read'],
      ['updateNotificationPreferences', 'PUT', 'orders:read'],
    ]);
    expect(ROUTE_CONTRACTS).toEqual(expect.arrayContaining([...NOTIFICATION_ROUTES]));
  });

  it('put every change on the record', () => {
    for (const route of NOTIFICATION_ROUTES) {
      // The preview of a template is a POST, for its text, and changes nothing.
      const isChange = route.method !== 'GET' && !('changesNothing' in route);
      expect('audit' in route).toBe(isChange);
    }
  });

  it('know the emails of NTF-001 and no others', () => {
    const storeId = 'store_01h455vb4pex5vsknk084sn02q';
    for (const type of NOTIFICATION_TYPES) {
      expect(previewNotification.params.safeParse({ storeId, type }).success).toBe(true);
    }
    expect(previewNotification.params.safeParse({ storeId, type: 'spam' }).success).toBe(false);
    expect(listEmailMessages.query.parse({ status: 'bounced' })).toEqual({
      limit: 25,
      status: 'bounced',
    });
    expect(listEmailMessages.query.safeParse({ type: 'spam' }).success).toBe(false);
  });

  it('take a clear yes or no', () => {
    expect(updateNotificationPreferences.body.safeParse({}).success).toBe(false);
    expect(updateNotificationPreferences.body.parse({ newOrder: false })).toEqual({
      newOrder: false,
    });
  });
});
