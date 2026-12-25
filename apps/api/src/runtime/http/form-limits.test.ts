import { manualClock, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { StorefrontCaller } from '../tenant/storefront-context.ts';
import { limitForm, senderHash, shopperAddress } from './form-limits.ts';
import { InProcessRateLimiter } from './rate-limit.ts';

const STORE = '0193a9c4-1a2b-7c3d-8e4f-0000000000a1' as Uuid;
const OTHER = '0193a9c4-1a2b-7c3d-8e4f-0000000000a2' as Uuid;
const LIMITED = { error: { code: 'rate_limited' } };

describe('the limits on a store’s forms (CNT-006)', () => {
  it('hold for one address in one store, and give way with time', async () => {
    const clock = manualClock(new Date('2026-12-24T10:00:00.000Z'));
    const limiter = new InProcessRateLimiter(clock);
    const send = (store = STORE, ip = '203.0.113.7') => limitForm(limiter, 'contact', store, ip);
    for (let sent = 0; sent < 5; sent += 1) await send();
    await expect(send()).rejects.toMatchObject(LIMITED);
    await expect(send(STORE, '203.0.113.8')).resolves.toBeUndefined();
    await expect(send(OTHER)).resolves.toBeUndefined();
    clock.advance(6 * 60_000);
    await expect(send()).resolves.toBeUndefined();
  });

  it('hold for the store, whatever addresses the messages come from', async () => {
    const limiter = new InProcessRateLimiter(manualClock(new Date('2026-12-24T10:00:00.000Z')));
    for (let sent = 0; sent < 30; sent += 1) {
      await limitForm(limiter, 'contact', STORE, `203.0.113.${String(sent)}`);
    }
    await expect(limitForm(limiter, 'contact', STORE, null)).rejects.toMatchObject(LIMITED);
    await expect(limitForm(limiter, 'newsletter', STORE, null)).resolves.toBeUndefined();
  });

  it('count by the address the storefront server names, or a headless client’s own', () => {
    const caller = (client: string) =>
      ({ context: { actor: { kind: 'storefront', client } } }) as unknown as StorefrontCaller;
    expect(shopperAddress(caller('first_party'), '10.0.0.1', '203.0.113.7')).toBe('203.0.113.7');
    expect(shopperAddress(caller('first_party'), '10.0.0.1', undefined)).toBeNull();
    expect(shopperAddress(caller('headless'), '198.51.100.4', '203.0.113.7')).toBe('198.51.100.4');
  });

  it('tell senders apart by a hash that needs the platform’s key', () => {
    const [ring, other] = ['ab', 'cd'].map((byte) => `k:${byte.repeat(32)}`) as [string, string];
    const hash = senderHash(ring, STORE, '203.0.113.7');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(senderHash(ring, STORE, '203.0.113.7')).toBe(hash);
    expect(senderHash(other, STORE, '203.0.113.7')).not.toBe(hash);
    expect(senderHash(ring, STORE, '203.0.113.8')).not.toBe(hash);
  });
});
