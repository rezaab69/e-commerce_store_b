// `pnpm events <command>`: inspects the outbox and the dead letters, and retries or discards them, and publishes lost events again
// (system architecture §10.3). It reads apps/api/.env like the processes; `pnpm events` without a
// command prints the status. Node.js runs this file directly.
import { systemClock } from '@sb/core';
import { createDatabase } from '@sb/db';
import { Queue } from 'bullmq';

import { loadApiEnv } from '../src/env.ts';
import {
  outboxStatus,
  republishSince,
  runEventsCommand,
} from '../src/runtime/events/events-command.ts';
import { DEAD_LETTER_QUEUE, DeadLetterInspector } from '../src/runtime/queue/dead-letters.ts';
import { QUEUE_PREFIX, queueConnection } from '../src/runtime/queue/job.ts';

const env = loadApiEnv();
const connection = createDatabase({
  url: env.DATABASE_URL,
  applicationName: 'sb-events-command',
  maxConnections: 1,
  onIdleError: () => undefined,
});
const deadLetters = new DeadLetterInspector(env);
const queues = ['events', DEAD_LETTER_QUEUE].map(
  (name) =>
    new Queue(name, {
      connection: queueConnection(env, 'sb-events-command'),
      prefix: QUEUE_PREFIX,
    }),
);

try {
  process.exitCode = await runEventsCommand(process.argv.slice(2), {
    outbox: () => outboxStatus(connection.db, systemClock.now()),
    queueCounts: async () =>
      Object.fromEntries(
        await Promise.all(
          queues.map(
            async (queue) =>
              [
                queue.name,
                await queue.getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed'),
              ] as const,
          ),
        ),
      ),
    deadLetters,
    republish: (hours) =>
      republishSince(connection.db, new Date(systemClock.now().getTime() - hours * 3_600_000)),
    print: (line) => {
      process.stdout.write(`${line}\n`);
    },
  });
} finally {
  await Promise.all([connection.close(), deadLetters.close(), ...queues.map((q) => q.close())]);
}
