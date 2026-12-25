import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { CustomerNames } from './names.ts';

const id = (n: number) => `0193a9c4-1a2b-7c3d-8e4f-${String(n).padStart(12, '0')}` as Uuid;

describe('what a customer is called elsewhere', () => {
  it('is their name, or the email of one who gave none', async () => {
    let reads = 0;
    const names = new CustomerNames({
      customers: () =>
        ({
          byIds: () => {
            reads += 1;
            return Promise.resolve([
              { id: id(1), firstName: 'Ada', lastName: '', email: 'ada@example.com' },
              { id: id(2), firstName: '', lastName: '', email: 'jo@example.com' },
              { id: id(3), firstName: '', lastName: '', email: null },
            ]);
          },
        }) as never,
    });

    expect([...(await names.of([id(1), id(2), id(3), id(4)]))]).toEqual([
      [id(1), 'Ada'],
      [id(2), 'jo@example.com'],
      [id(3), ''],
    ]);
    expect((await names.of([])).size).toBe(0);
    expect(reads).toBe(1);
  });
});
