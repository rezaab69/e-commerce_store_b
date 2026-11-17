// The unit of work against the migrated test database.
import { createUuidV7Generator, InvariantError, type Uuid } from '@sb/core';
import { createDatabase } from '@sb/db';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, inject, it } from 'vitest';

import { UnitOfWork } from './unit-of-work.ts';

const { database } = inject('testServices');
const connection = createDatabase({
  url: database.runtime,
  applicationName: 'sb-test',
  onIdleError: () => undefined,
});
const unitOfWork = new UnitOfWork(connection.db);
const ids = createUuidV7Generator();
const store: Uuid = ids.next();

afterAll(async () => {
  await connection.close();
});

async function currentStoreId(): Promise<unknown> {
  const result = await unitOfWork.transaction.execute(
    sql`select tenant.current_store_id()::text as store`,
  );
  return result.rows[0]?.store;
}

describe('UnitOfWork', () => {
  it('runs the work in one transaction scoped to the store', async () => {
    const seen = await unitOfWork.run(store, async () => ({
      setting: await currentStoreId(),
      storeId: unitOfWork.storeId,
    }));

    expect(seen).toEqual({ setting: store, storeId: store });
  });

  it('lets nested work of the same store join the open transaction', async () => {
    const [outer, inner] = await unitOfWork.run(store, async () => {
      const first = unitOfWork.transaction;
      const second = await unitOfWork.run(store, () => Promise.resolve(unitOfWork.transaction));
      return [first, second];
    });

    expect(inner).toBe(outer);
  });

  it('refuses to switch stores inside a unit', async () => {
    await expect(
      unitOfWork.run(store, () => unitOfWork.run(ids.next(), () => Promise.resolve())),
    ).rejects.toThrow(InvariantError);
  });

  it('has no transaction outside a unit', () => {
    expect(() => unitOfWork.transaction).toThrow(/No unit of work is open/);
  });
});
