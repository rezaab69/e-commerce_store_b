// The unit of work and the tenant repository base against the migrated test database.
import { createUuidV7Generator, InvariantError, type Uuid } from '@sb/core';
import { createDatabase } from '@sb/db';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, inject, it } from 'vitest';

import type { StoreContext } from '../tenant/store-context.ts';
import { TenantRepository } from './tenant-repository.ts';
import { UnitOfWork } from './unit-of-work.ts';

const { database } = inject('testServices');
const connection = createDatabase({
  url: database.runtime,
  applicationName: 'sb-test',
  onIdleError: () => undefined,
});
const unitOfWork = new UnitOfWork(connection.db, { DATABASE_POOL_MAX: 10 });
const ids = createUuidV7Generator();
const store: Uuid = ids.next();
const context: StoreContext = { storeId: store, actor: { kind: 'system', task: 'test' } };

afterAll(async () => {
  await connection.close();
});

/** Reads the store setting of the transaction it was built from. */
class SettingProbe extends TenantRepository {
  async setting(): Promise<unknown> {
    const result = await this.tx.execute(sql`select tenant.current_store_id()::text as store`);
    return result.rows[0]?.store;
  }

  get transaction(): unknown {
    return this.tx;
  }
}

describe('UnitOfWork', () => {
  it('runs the work in one transaction scoped to the store, with its context', async () => {
    const seen = await unitOfWork.run(context, async () => ({
      setting: await new SettingProbe(unitOfWork.scope).setting(),
      context: unitOfWork.context,
    }));

    expect(seen).toEqual({ setting: store, context });
  });

  it('lets nested work of the same store join the open transaction and keep its context', async () => {
    const [outer, inner, innerContext] = await unitOfWork.run(context, async () => {
      const first = new SettingProbe(unitOfWork.scope).transaction;
      const nested = await unitOfWork.run(
        { storeId: store, actor: { kind: 'system', task: 'nested' } },
        () => Promise.resolve([new SettingProbe(unitOfWork.scope).transaction, unitOfWork.context]),
      );
      return [first, ...nested];
    });

    expect(inner).toBe(outer);
    expect(innerContext).toEqual(context);
  });

  it('hands control-plane work the open transaction, and none outside a unit', async () => {
    const [control, tenant] = await unitOfWork.run(context, () =>
      Promise.resolve([
        unitOfWork.controlTransaction(),
        new SettingProbe(unitOfWork.scope).transaction,
      ]),
    );

    expect(control).toBe(tenant);
    expect(unitOfWork.controlTransaction()).toBeUndefined();
  });

  it('refuses to switch stores inside a unit', async () => {
    await expect(
      unitOfWork.run(context, () =>
        unitOfWork.run({ ...context, storeId: ids.next() }, () => Promise.resolve()),
      ),
    ).rejects.toThrow(InvariantError);
  });

  it('has no scope or context outside a unit', () => {
    expect(() => unitOfWork.scope).toThrow(/No unit of work is open/);
    expect(() => unitOfWork.context).toThrow(/No unit of work is open/);
  });
});

describe('TenantRepository', () => {
  it('is built only from the scope of a unit of work', () => {
    expect(() => new SettingProbe({ context })).toThrow(/UnitOfWork.scope/);
  });
});
