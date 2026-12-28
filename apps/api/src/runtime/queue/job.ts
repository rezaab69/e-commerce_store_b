// Jobs and their producers (system architecture §10.2–10.3). A job belongs to one queue, has a
// name and a payload schema. The producer validates the payload before enqueueing it, and the
// worker validates it again: a job can outlive the code that enqueued it.
import { invariant } from '@sb/core';
import type { JobsOptions } from 'bullmq';
import type { z } from 'zod';

import type { ApiEnv } from '../../env.ts';
import { queueTelemetry } from '../telemetry/queue-telemetry.ts';

/**
 * The queues in use. System architecture §10.2 lists the rest; each is added with its first job.
 * `sample` is the queue of the runtime's own tests: no process consumes it.
 */
export const QUEUE_NAMES = [
  'bulk',
  'email',
  'events',
  'media',
  'payments',
  'scheduled',
  'search-index',
  'storefront-cache',
  'webhooks-out',
  'sample',
] as const;

export type QueueName = (typeof QUEUE_NAMES)[number];

/**
 * Queues whose jobs run no more than this many at a time across every worker process. The search
 * index's writes must not overtake each other (P2-WP5): one at a time.
 */
export const QUEUE_GLOBAL_CONCURRENCY: Readonly<Partial<Record<QueueName, number>>> = Object.freeze(
  { 'search-index': 1 },
);

/** Queue keys start with this; Valkey also holds caches and rate limits. */
export const QUEUE_PREFIX = 'queue';

/** Retries with exponential backoff; finished jobs are kept for a while, then removed. */
export const DEFAULT_JOB_OPTIONS = Object.freeze({
  attempts: 5,
  backoff: { type: 'exponential', delay: 1_000 },
  removeOnComplete: { age: 24 * 3_600, count: 1_000 },
  removeOnFail: { age: 7 * 24 * 3_600 },
} satisfies JobsOptions);

export interface JobDefinition<P extends z.ZodType = z.ZodType> {
  readonly queue: QueueName;
  /** `<queue>.<action>`, for example `sample.echo`. */
  readonly name: string;
  /** Small and made of identifiers, never large blobs (system architecture §10.3). */
  readonly payload: P;
  readonly options?: JobsOptions;
  /**
   * For a job the worker runs on a timetable: a cron pattern in UTC, such as `15 3 * * *`. The
   * worker registers it at start; BullMQ makes one job per tick, whichever worker takes it.
   */
  readonly schedule?: string;
}

export function defineJob<P extends z.ZodType>(definition: JobDefinition<P>): JobDefinition<P> {
  const prefix = `${definition.queue}.`;
  invariant(
    definition.name.startsWith(prefix) &&
      /^[a-z][a-z0-9_]*$/.test(definition.name.slice(prefix.length)),
    `Job ${definition.name} must be named ${prefix}<action>`,
  );
  return Object.freeze(definition);
}

/** The Valkey connection of a BullMQ queue or worker. */
export interface QueueConnection {
  readonly url: string;
  readonly connectionName: string;
  readonly maxRetriesPerRequest: null;
}

export function queueConnection(env: ApiEnv, connectionName: string): QueueConnection {
  // Workers block on Valkey and must wait out an outage: no limit on retries per command.
  return { url: env.VALKEY_URL, connectionName, maxRetriesPerRequest: null };
}

/**
 * The options of a producer's BullMQ `Queue`: its connection, the key prefix, and the telemetry
 * that carries the producer's trace into the job (infrastructure §8).
 */
export function producerQueueOptions(
  env: ApiEnv,
  connectionName: string,
): { connection: QueueConnection; prefix: string; telemetry: ReturnType<typeof queueTelemetry> } {
  return {
    connection: queueConnection(env, connectionName),
    prefix: QUEUE_PREFIX,
    telemetry: queueTelemetry(),
  };
}

/** The part of a BullMQ `Queue` a producer uses. */
export interface JobQueue {
  readonly name: string;
  add(
    name: string,
    data: unknown,
    options?: JobsOptions,
  ): Promise<{ readonly id?: string | undefined }>;
}

/**
 * Validates the payload and adds the job to its queue.
 *
 * @returns the job's identifier.
 * @throws {InvariantError} when the queue or the payload is wrong: a defect in the producer.
 */
export async function enqueueJob<J extends JobDefinition>(
  queue: JobQueue,
  job: J,
  payload: z.input<J['payload']>,
  options: JobsOptions = {},
): Promise<string> {
  invariant(
    queue.name === job.queue,
    `${job.name} belongs to the ${job.queue} queue, not ${queue.name}`,
  );
  const parsed = job.payload.safeParse(payload);
  invariant(parsed.success, `The payload of ${job.name} does not match its schema`);
  const added = await queue.add(job.name, parsed.data, {
    ...DEFAULT_JOB_OPTIONS,
    ...job.options,
    ...options,
  });
  invariant(added.id !== undefined, `The queue returned no identifier for ${job.name}`);
  return added.id;
}
