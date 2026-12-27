// Builds what `pnpm platform` runs on: the runtime role for lookups and store changes, and the
// system role (`SYSTEM_DATABASE_URL`) for platform staff only, which nothing else may write. The
// script in apps/api/scripts calls this, because only system code may open the system role.
import { parseKeyRing } from '@sb/contracts/signed-token';
import { type Clock, systemClock } from '@sb/core';
import { createDatabase } from '@sb/db';
import { createSystemDatabase, type SystemDatabase } from '@sb/db/system';
import { Queue } from 'bullmq';

import type { ApiEnv } from '../env.ts';
// Not through the module's index.ts: Node.js runs this without a build, and cannot run decorators.
import { ENTITLEMENTS_TOPIC } from '../modules/billing/application/entitlements-service.ts';
import { PlanCatalog } from '../modules/billing/application/plan-catalog.ts';
import { PostgresPlanCatalog } from '../modules/billing/infrastructure/postgres-plan-catalog.ts';
import { StaffAdmin } from '../modules/platform/application/staff-admin.ts';
import { EVERY_KEY } from '../runtime/cache/cache-invalidation.ts';
import { producerQueueOptions } from '../runtime/queue/job.ts';
import { LocalKeyManagement, SecretBox } from '../runtime/security/key-management.ts';
import { CollectionRebuilder } from './collection-rebuild.ts';
import { KeyRotation } from './key-rotation.ts';
import type { PlatformCommandDependencies } from './platform-command.ts';
import { PlatformDirectory } from './platform-directory.ts';
import { SearchReindexer } from './search-reindex.ts';
import { SecondFactorReset } from './second-factor-reset.ts';
import { ReturnedPayments } from './returned-payments.ts';
import { SystemStaffRepository } from './staff-repository.ts';
import { StoreStatusChanger } from './store-status.ts';
import { StuckPayments } from './stuck-payments.ts';
import { ThemeBackfill } from './theme-backfill.ts';

const APPLICATION_NAME = 'sb-platform-command';

export interface PlatformCli {
  readonly dependencies: Omit<PlatformCommandDependencies, 'operator' | 'print' | 'readFile'>;
  close(): Promise<void>;
}

function keyRotation(env: ApiEnv, db: SystemDatabase, clock: Clock): KeyRotation {
  const ring = parseKeyRing(env.CREDENTIAL_KEYS);
  return new KeyRotation(db, new SecretBox(new LocalKeyManagement(ring)), ring[0].id, clock);
}

/** `publish` tells every process to drop its cached entry `key` of `topic`. */
export function openPlatformCli(
  env: ApiEnv,
  publish: (topic: string, key: string) => Promise<void>,
  clock: Clock = systemClock,
): PlatformCli {
  const runtime = createDatabase({
    url: env.DATABASE_URL,
    applicationName: APPLICATION_NAME,
    maxConnections: 1,
    onIdleError: () => undefined,
  });
  const system =
    env.SYSTEM_DATABASE_URL === undefined
      ? undefined
      : createSystemDatabase({
          url: env.SYSTEM_DATABASE_URL,
          applicationName: APPLICATION_NAME,
          maxConnections: 1,
          onIdleError: () => undefined,
        });
  // Reindexes are queued for the worker (P2.5.4).
  const searchQueue = new Queue('search-index', producerQueueOptions(env, APPLICATION_NAME));
  const emailQueue = new Queue('email', producerQueueOptions(env, APPLICATION_NAME));
  return {
    dependencies: {
      directory: new PlatformDirectory(runtime.db, clock),
      statuses: new StoreStatusChanger(runtime.db, env.STORES_DOMAIN, clock),
      collections: new CollectionRebuilder(runtime.db, clock),
      search: new SearchReindexer(runtime.db, searchQueue, clock),
      themes: new ThemeBackfill(runtime.db, clock),
      plans: new PlanCatalog(new PostgresPlanCatalog(runtime.db), clock, {
        invalidate: (storeId) => publish(ENTITLEMENTS_TOPIC, storeId ?? EVERY_KEY),
      }),
      stuck: system === undefined ? undefined : new StuckPayments(system.db, clock),
      keys: system === undefined ? undefined : keyRotation(env, system.db, clock),
      accounts: new SecondFactorReset(runtime.db, emailQueue, clock),
      returned: new ReturnedPayments(runtime.db, clock),
      staff:
        system === undefined
          ? undefined
          : new StaffAdmin(new SystemStaffRepository(system.db), clock, publish),
    },
    async close() {
      await Promise.all([
        runtime.close(),
        system?.close(),
        searchQueue.close(),
        emailQueue.close(),
      ]);
    },
  };
}
