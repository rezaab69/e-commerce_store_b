import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { customerTestbed } from '../test-support/testbed.ts';
import { shortened } from './email-preferences.ts';

const STORE = '0193a9c4-1a2b-7c3d-8e4f-0000000000a1' as Uuid;
const OTHER = '0193a9c4-1a2b-7c3d-8e4f-0000000000a2' as Uuid;

async function subscriber() {
  const bed = customerTestbed();
  await bed.newsletter.execute('ada@example.test', 'en');
  const member = await bed.audience.member(STORE, 'ada@example.test');
  if (member === null) throw new Error('Not subscribed');
  return { bed, member };
}

describe('unsubscribing (MKT-003)', () => {
  it('takes the customer out of every later marketing email', async () => {
    const { bed, member } = await subscriber();
    expect(await bed.preferences.get(STORE, member.token)).toEqual({
      ok: true,
      value: { email: 'a…@example.test', marketing: true },
    });

    expect(await bed.preferences.set(STORE, member.token, false)).toMatchObject({
      ok: true,
      value: { marketing: false },
    });

    expect(await bed.audience.member(STORE, 'ada@example.test')).toBeNull();
    expect(bed.told).toEqual(['created', 'subscribed (newsletter)', 'unsubscribed (email_link)']);
  });

  it('is recorded once, however often the link is used', async () => {
    const { bed, member } = await subscriber();
    await bed.preferences.set(STORE, member.token, false);
    const events = bed.events.length;
    await bed.preferences.set(STORE, member.token, false);
    expect(bed.events).toHaveLength(events);

    await bed.preferences.set(STORE, member.token, true);
    expect(await bed.audience.member(STORE, 'ada@example.test')).toEqual(member);
  });

  it('needs the link of this store', async () => {
    const { bed, member } = await subscriber();
    for (const [store, token] of [
      [OTHER, member.token],
      [STORE, 'made-up'],
      // As the platform makes them, for a customer the store has not.
      [STORE, member.token.replace(member.customerId, OTHER)],
    ] as const) {
      const refused = { ok: false, error: { code: 'not_found' } };
      expect(await bed.preferences.get(store, token)).toMatchObject(refused);
      expect(await bed.preferences.set(store, token, false)).toMatchObject(refused);
    }
  });

  it('never wrote to someone who did not ask for it', async () => {
    const { bed } = await subscriber();
    expect(await bed.audience.member(STORE, 'nobody@example.test')).toBeNull();
  });

  it('counts the box ticked at a checkout that was left, order or not', async () => {
    const bed = customerTestbed();
    const agreedAt = new Date(bed.clock.now().getTime() - 60_000);
    const invited = await bed.audience.invited(STORE, { email: 'new@example.test', agreedAt });

    expect(invited).toEqual(await bed.audience.member(STORE, 'new@example.test'));
    expect(await bed.useCases.get(invited?.customerId ?? OTHER)).toMatchObject({
      value: { customer: { consent: { accepted: true, changedAt: agreedAt, source: 'checkout' } } },
    });
    expect(
      await bed.audience.invited(STORE, { email: 'other@example.test', agreedAt: null }),
    ).toBeNull();
  });

  it('counts for more than a box ticked before it', async () => {
    const { bed, member } = await subscriber();
    const agreedAt = bed.clock.now();
    bed.clock.advance(60_000);
    await bed.preferences.set(STORE, member.token, false);

    const asked = { email: 'ada@example.test', agreedAt };
    expect(await bed.audience.invited(STORE, asked)).toBeNull();
    const later = new Date(agreedAt.getTime() + 120_000);
    expect(await bed.audience.invited(STORE, { ...asked, agreedAt: later })).toEqual(member);
  });

  it('shows the address only as far as its owner recognizes it', () => {
    expect(shortened('ada@example.test')).toBe('a…@example.test');
    expect(shortened('@odd')).toBe('…@odd');
  });
});
