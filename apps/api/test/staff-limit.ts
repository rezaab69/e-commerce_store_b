// A trial allows five members of staff. Suites whose subject is something else, such as the matrix
// of roles, need more in one store: platform staff would give it an override, as this does.
import type { INestApplicationContext } from '@nestjs/common';
import type { Uuid } from '@sb/core';
import pg from 'pg';

import { EntitlementsService } from '../src/modules/billing/index.ts';

export async function liftStaffLimit(
  api: INestApplicationContext,
  systemUrl: string,
  storeId: Uuid,
): Promise<void> {
  const client = new pg.Client({ connectionString: systemUrl });
  await client.connect();
  try {
    await client.query(
      `insert into platform.entitlement_overrides (store_id, key, value, reason, created_at, updated_at)
       values ($1, 'staff.max', 'null', 'A test suite with many members', now(), now())`,
      [storeId],
    );
  } finally {
    await client.end();
  }
  await api.get(EntitlementsService, { strict: false }).invalidate(storeId);
}
