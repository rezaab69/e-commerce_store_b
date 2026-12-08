// `pnpm flags <command>`: lists, creates, switches, targets and removes feature flags (PLT-005).
// It reads apps/api/.env like the processes, and tells every running process to drop its cached
// flags over Valkey; a process that misses it expires them within 60 s. Node.js runs this file
// directly.
import { userInfo } from 'node:os';

import { systemClock } from '@sb/core';
import { createDatabase } from '@sb/db';
import { Redis } from 'ioredis';

// The module's index.ts loads its NestJS module, whose decorators Node.js cannot strip.
import { FlagAdmin } from '../src/modules/platform/application/flag-admin.ts';
import { PostgresFlagRepository } from '../src/modules/platform/infrastructure/postgres-platform-repositories.ts';
import { runFlagsCommand } from '../src/modules/platform/interface/flags-command.ts';
import {
  INVALIDATION_CHANNEL,
  invalidationMessage,
} from '../src/runtime/cache/cache-invalidation.ts';
import { loadApiEnv } from '../src/env.ts';

const env = loadApiEnv();
const connection = createDatabase({
  url: env.DATABASE_URL,
  applicationName: 'sb-flags-command',
  maxConnections: 1,
  onIdleError: () => undefined,
});
const valkey = new Redis(env.VALKEY_URL, {
  connectionName: 'sb-flags-command',
  maxRetriesPerRequest: 1,
});
const print = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

try {
  const admin = new FlagAdmin(
    new PostgresFlagRepository(connection.db),
    systemClock,
    async (topic, key) => {
      try {
        await valkey.publish(INVALIDATION_CHANNEL, invalidationMessage(topic, key));
      } catch {
        print('Valkey is unreachable: running processes pick up the change within 60 s.');
      }
    },
  );
  process.exitCode = await runFlagsCommand(process.argv.slice(2), {
    admin,
    operator: userInfo().username,
    print,
  });
} finally {
  await connection.close();
  valkey.disconnect();
}
