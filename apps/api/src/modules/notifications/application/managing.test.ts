import { describe, expect, it } from 'vitest';

import { notificationTestbed, person, STORE } from '../test-support/testbed.ts';
import { ManageNotifications, TESTS_PER_HOUR } from './managing.ts';

function managing() {
  const bed = notificationTestbed();
  return { ...bed, notifications: new ManageNotifications(bed.deps) };
}

describe('staff and the emails of their store (P4.10.5)', () => {
  it('see each of them with a made-up order', async () => {
    const { notifications, sent, log } = managing();
    for (const { type, audience } of await notifications.templates()) {
      const preview = await notifications.preview(STORE, type);
      expect(preview.subject).not.toBe('');
      expect(preview.from).toBe('Lamps <& Co>');
      expect(preview.replyTo).toBe(audience === 'staff' ? '' : 'hello@lamps.example.com');
      expect(preview.html).toContain('Lamps &lt;&amp; Co&gt;');
    }
    expect(sent).toEqual([]);
    expect(log.rows).toEqual([]);
  });

  it('send a test as often as they like, up to a limit in an hour', async () => {
    const { notifications, requested, clock } = managing();
    for (let sent = 0; sent < TESTS_PER_HOUR; sent += 1) {
      expect(await notifications.sendTest('order_confirmation', 'bob@example.com')).toMatchObject({
        ok: true,
        value: { isTest: true, toEmail: 'bob@example.com', status: 'queued' },
      });
    }
    expect(await notifications.sendTest('order_confirmation', 'bob@example.com')).toMatchObject({
      ok: false,
      error: { code: 'rate_limited' },
    });
    expect(requested).toHaveLength(TESTS_PER_HOUR);
    clock.advance(3_600_001);
    expect(await notifications.sendTest('order_confirmation', 'bob@example.com')).toMatchObject({
      ok: true,
    });
  });

  it('are told of new orders when they own the store, until they choose', async () => {
    const { notifications } = managing();
    const { userId } = person('bob@example.com');
    const everything = { newOrder: true, lowStock: true };
    expect(await notifications.choicesOf(userId, true)).toEqual(everything);
    expect(await notifications.choicesOf(userId, false)).toEqual({
      newOrder: false,
      lowStock: false,
    });
    // What is left out stays as it was.
    await notifications.choose(userId, true, { newOrder: false });
    expect(await notifications.choicesOf(userId, true)).toEqual({ ...everything, newOrder: false });
    await notifications.choose(userId, true, { newOrder: true, lowStock: false });
    await notifications.choose(userId, true, { newOrder: false });
    expect(await notifications.choicesOf(userId, true)).toEqual({
      newOrder: false,
      lowStock: false,
    });
  });
});
