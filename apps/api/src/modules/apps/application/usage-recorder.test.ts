import { manualClock, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { type UsageBatch, UsageRecorder } from './usage-recorder.ts';

const STORE = '0193a9c4-1a2b-7c3d-8e4f-5a6b7c8d9e0f' as Uuid;
const OTHER = '0193a9c4-1a2b-7c3d-8e4f-0000000000ee' as Uuid;
const TOKEN = '0193a9c4-1a2b-7c3d-8e4f-000000000001' as Uuid;

function start() {
  const clock = manualClock('2026-12-28T23:59:59.000Z');
  const written: [Uuid, UsageBatch][] = [];
  const failures: unknown[] = [];
  const database = { broken: new Set<Uuid>() };
  const recorder = new UsageRecorder(
    clock,
    (storeId, batch) => {
      if (database.broken.has(storeId)) return Promise.reject(new Error('away'));
      written.push([storeId, batch]);
      return Promise.resolve();
    },
    (error) => failures.push(error),
  );
  return { clock, written, failures, database, recorder };
}

describe('UsageRecorder', () => {
  it('adds answers up by day, operation and kind, and writes them once', async () => {
    const { clock, recorder, written } = start();
    for (const status of [200, 404, 429, 500]) recorder.record(STORE, TOKEN, 'getStore', status);
    clock.advance(1_000);
    recorder.record(STORE, TOKEN, 'getStore', 201);
    await recorder.flush();
    await recorder.flush();

    const row = { apiTokenId: TOKEN, operationId: 'getStore' };
    expect(written).toEqual([
      [
        STORE,
        {
          rows: [
            { ...row, day: '2026-12-28', requests: 4, refused: 1, rateLimited: 1, failed: 1 },
            { ...row, day: '2026-12-29', requests: 1, refused: 0, rateLimited: 0, failed: 0 },
          ],
          lastUsed: new Map([[TOKEN, new Date('2026-12-29T00:00:00.000Z')]]),
        },
      ],
    ]);
  });

  it('does not take a refused token for a used one', async () => {
    const { recorder, written } = start();
    recorder.record(STORE, TOKEN, 'getStore', 401);
    await recorder.flush();

    expect(written[0]?.[1].lastUsed.size).toBe(0);
    expect(written[0]?.[1].rows).toMatchObject([{ requests: 1, refused: 1 }]);
  });

  it('counts on what could not be written, and holds no other store up', async () => {
    const { recorder, written, failures, database, clock } = start();
    database.broken.add(STORE);
    recorder.record(STORE, TOKEN, 'getStore', 200);
    recorder.record(OTHER, TOKEN, 'getStore', 200);
    await recorder.flush();
    expect(failures).toHaveLength(1);
    expect(written.map(([storeId]) => storeId)).toEqual([OTHER]);

    database.broken.clear();
    clock.advance(500);
    recorder.record(STORE, TOKEN, 'getStore', 200);
    await recorder.flush();
    expect(written[1]).toMatchObject([STORE, { rows: [{ requests: 2 }] }]);
    expect(written[1]?.[1].lastUsed.get(TOKEN)).toEqual(new Date('2026-12-28T23:59:59.500Z'));
  });
});
