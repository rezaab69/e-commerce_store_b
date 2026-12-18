import { LOOKUP_SCRIPT, UNLOCK_SCRIPT } from '@sb/contracts/shared-cache';
import { describe, expect, it, vi } from 'vitest';

import type { StoredAnswer } from './shared-cache.ts';
import { ValkeyCacheBackend } from './valkey-backend.ts';

const entry: StoredAnswer = {
  body: '{"title":"Lamp"}',
  headers: [['content-type', 'application/json']],
  etag: 'W/"1"',
  tags: ['store:store_1', 'product:prd_1'],
  storedAt: 1_765_000_000_000_001,
  freshUntil: 1_765_000_300_000_001,
};

function valkey() {
  const transaction = {
    hset: vi.fn(() => transaction),
    expire: vi.fn(() => transaction),
    exec: vi.fn(() =>
      Promise.resolve([
        [null, 2],
        [null, 1],
      ]),
    ),
  };
  const commands = {
    eval: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    set: vi.fn<(...args: unknown[]) => Promise<string | null>>(() => Promise.resolve('OK')),
    del: vi.fn<(...args: unknown[]) => Promise<number>>(() => Promise.resolve(1)),
    multi: vi.fn(() => transaction),
  };
  return { commands, transaction, backend: new ValkeyCacheBackend(commands as never) };
}

describe('ValkeyCacheBackend', () => {
  it('reads an answer with its tags’ latest invalidation and Valkey’s clock', async () => {
    const { commands, backend } = valkey();
    commands.eval.mockResolvedValue([
      JSON.stringify(entry),
      '1765000000000000',
      '1765000100',
      '000042',
    ]);

    const looked = await backend.lookup('store:store_1 http://api/storefront/v1/products/lamp');

    expect(looked).toEqual({
      entry,
      invalidatedAt: 1_765_000_000_000_000,
      now: 1_765_000_100_000_042,
    });
    const [script, keys, key, prefix] = commands.eval.mock.calls[0] ?? [];
    expect([script, keys, prefix]).toEqual([LOOKUP_SCRIPT, 1, 'sfc:tag:']);
    expect(key).toMatch(/^sfc:entry:[A-Za-z0-9_-]{43}$/u);
  });

  it('keys two stores’ answers to the same address apart', async () => {
    const { commands, backend } = valkey();
    commands.eval.mockResolvedValue([null, '0', '1', '0']);

    await backend.lookup('store:store_1 http://api/storefront/v1/products/lamp');
    await backend.lookup('store:store_2 http://api/storefront/v1/products/lamp');

    const keys = commands.eval.mock.calls.map((call) => call[2]);
    expect(new Set(keys).size).toBe(2);
  });

  it('counts nothing kept, and an entry of another shape, as none', async () => {
    const { commands, backend } = valkey();
    commands.eval
      .mockResolvedValueOnce([null, '0', '1765000000', '000000'])
      .mockResolvedValueOnce(['{"body":1}', '0', '1765000000', '000000']);

    await expect(backend.lookup('k')).resolves.toMatchObject({ entry: null, invalidatedAt: 0 });
    await expect(backend.lookup('k')).resolves.toMatchObject({ entry: null });
  });

  it('keeps an answer with its tags for an hour, in one transaction', async () => {
    const { transaction, backend } = valkey();

    await backend.store('k', entry);

    const [key, fields] = transaction.hset.mock.calls[0] as unknown as [string, object];
    expect(fields).toEqual({ d: JSON.stringify(entry), t: 'store:store_1,product:prd_1' });
    expect(transaction.expire).toHaveBeenCalledWith(key, 3_600);
  });

  it('fails when Valkey refused to keep it', async () => {
    const { transaction, backend } = valkey();
    transaction.exec.mockResolvedValue([[new Error('OOM'), null] as never, [null, 1]]);

    await expect(backend.store('k', entry)).rejects.toThrow('OOM');
  });

  it('locks with a token that expires, and unlocks only its own lock', async () => {
    const { commands, backend } = valkey();

    await expect(backend.lock('k', 'token-1', 3_000)).resolves.toBe(true);
    commands.set.mockResolvedValueOnce(null);
    await expect(backend.lock('k', 'token-2', 3_000)).resolves.toBe(false);
    await backend.unlock('k', 'token-1');
    await backend.remove('k');

    const [lockKey, token, px, ms, nx] = commands.set.mock.calls[0] as unknown as unknown[];
    expect([token, px, ms, nx]).toEqual(['token-1', 'PX', 3_000, 'NX']);
    expect(String(lockKey)).toMatch(/^sfc:lock:/u);
    expect(commands.eval).toHaveBeenCalledWith(UNLOCK_SCRIPT, 1, lockKey, 'token-1');
    expect(String(commands.del.mock.calls[0])).toMatch(/^sfc:entry:/u);
  });
});

describe('createValkeyClient', () => {
  it('fails a command at once while Valkey is unreachable, and reports the outage', async () => {
    const errors: Error[] = [];
    const { createValkeyClient } = await import('./valkey-backend.ts');
    // Port 1 refuses every connection.
    const client = createValkeyClient('redis://127.0.0.1:1', { onError: (e) => errors.push(e) });
    try {
      await expect(client.get('k')).rejects.toThrow();
      await vi.waitFor(() => {
        expect(errors.length).toBeGreaterThan(0);
      });
    } finally {
      client.disconnect();
    }
  });
});
