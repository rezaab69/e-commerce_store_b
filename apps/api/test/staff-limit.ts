// A trial allows five members of staff and no API tokens. Suites whose subject is something else, such
// as the matrix of roles, need more in one store: platform staff would give it an override, as this
// does.
import type { INestApplicationContext } from '@nestjs/common';
import type { EntitlementKey } from '@sb/contracts';
import type { Uuid } from '@sb/core';
import pg from 'pg';

import { EntitlementsService } from '../src/modules/billing/index.ts';

async function override(
  api: INestApplicationContext,
  systemUrl: string,
  storeId: Uuid,
  key: EntitlementKey,
  value: boolean | null,
): Promise<void> {
  const client = new pg.Client({ connectionString: systemUrl });
  await client.connect();
  try {
    await client.query(
      `insert into platform.entitlement_overrides (store_id, key, value, reason, created_at, updated_at)
       values ($1, $2, $3, 'A test suite whose subject is something else', now(), now())
       on conflict (store_id, key) do update set value = excluded.value`,
      [storeId, key, JSON.stringify(value)],
    );
  } finally {
    await client.end();
  }
  await api.get(EntitlementsService, { strict: false }).invalidate(storeId);
}

export function liftStaffLimit(
  api: INestApplicationContext,
  systemUrl: string,
  storeId: Uuid,
): Promise<void> {
  return override(api, systemUrl, storeId, 'staff.max', null);
}

/** Lets the store use API tokens, or no more. */
export function setApiAccess(
  api: INestApplicationContext,
  systemUrl: string,
  storeId: Uuid,
  isIncluded = true,
): Promise<void> {
  return override(api, systemUrl, storeId, 'api.access', isIncluded);
}
