// `pnpm platform <command>`: finds organizations and stores, shows a store, changes its status,
// and administers platform staff (P1-WP9; runbook: docs/operations/platform-cli.md). It reads
// apps/api/.env like the processes; after a staff change it tells every running process to drop
// its cached answer over Valkey. Node.js runs this file directly.
import { readFile } from 'node:fs/promises';
import { userInfo } from 'node:os';

import { Redis } from 'ioredis';

import { loadApiEnv } from '../src/env.ts';
import {
  INVALIDATION_CHANNEL,
  invalidationMessage,
} from '../src/runtime/cache/cache-invalidation.ts';
import { openPlatformCli } from '../src/system/platform-cli.ts';
import { runPlatformCommand } from '../src/system/platform-command.ts';

const env = loadApiEnv();
const valkey = new Redis(env.VALKEY_URL, {
  connectionName: 'sb-platform-command',
  maxRetriesPerRequest: 1,
  lazyConnect: true,
});
const print = (line: string): void => {
  process.stdout.write(`${line}\n`);
};
const cli = openPlatformCli(env, async (topic, key) => {
  try {
    await valkey.publish(INVALIDATION_CHANNEL, invalidationMessage(topic, key));
  } catch {
    print('Valkey is unreachable: running processes pick up the change within 60 s.');
  }
});

try {
  process.exitCode = await runPlatformCommand(process.argv.slice(2), {
    ...cli.dependencies,
    readFile: (path) => readFile(path, 'utf8'),
    operator: userInfo().username,
    print,
  });
} finally {
  await cli.close();
  valkey.disconnect();
}
