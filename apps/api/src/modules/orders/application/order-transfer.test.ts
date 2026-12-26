import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { OrderTransfer } from './order-transfer.ts';

const id = (n: number) => `0193a9c4-1a2b-7c3d-8e4f-${String(n).padStart(12, '0')}` as Uuid;

describe('the orders of an export (ORD-007)', () => {
  it('are whole ones, the newest first, without those deleted meanwhile', async () => {
    const asked: unknown[] = [];
    const orders = {
      list: (query: unknown) => {
        asked.push(query);
        return Promise.resolve([{ id: id(1) }, { id: id(2) }]);
      },
      find: (one: Uuid) => Promise.resolve(one === id(2) ? null : { order: { id: one } }),
    };
    const transfer = new OrderTransfer(() => orders as never);
    const value = new Date('2026-12-01T00:00:00.000Z');

    expect(await transfer.exportPage({}, { value, id: id(9) }, 50)).toEqual([
      { order: { id: id(1) } },
    ]);
    expect(await transfer.exportPage({}, null, 50)).toHaveLength(1);
    expect(asked).toEqual([
      { after: { at: value, id: id(9) }, direction: 'desc', limit: 50 },
      { after: null, direction: 'desc', limit: 50 },
    ]);
  });
});
