// Jobs of one store (system architecture §7.2, §10.3; P1.3.3). The job envelope carries the store
// beside the job's own data. The producer does not name the store: it is taken from the unit of
// work the producer runs in, so a job acts only on the store whose request or job enqueued it.
// The worker restores the store with `TenantJobProcessor`, which runs the job in a unit of work
// of that store, so row-level security applies to everything the job does. A job that calls the
// network extends `SteppedTenantJobProcessor` instead, whose steps are units of their own: no
// transaction stays open across a network call.
import { isUuid, type Uuid } from '@sb/core';
import type { JobsOptions } from 'bullmq';
import { z } from 'zod';

import type { StoreContext } from '../tenant/store-context.ts';
import { defineJob, enqueueJob, type JobDefinition, type JobQueue, type QueueName } from './job.ts';
import type { JobContext, JobProcessor } from './worker-host.ts';

const StoreIdSchema = z.custom<Uuid>(
  (value) => typeof value === 'string' && isUuid(value),
  'Expected the store as a canonical UUID',
);

/** The payload of a tenant job: its store and its own data. */
type TenantEnvelope<D extends z.ZodType> = z.ZodObject<{
  storeId: typeof StoreIdSchema;
  data: D;
}>;

export type TenantJobDefinition<D extends z.ZodType = z.ZodType> = JobDefinition<
  TenantEnvelope<D>
> & {
  /** The schema of the job's own data, inside the envelope. */
  readonly data: D;
};

export function defineTenantJob<D extends z.ZodType>(definition: {
  readonly queue: QueueName;
  readonly name: string;
  readonly data: D;
  readonly options?: JobsOptions;
}): TenantJobDefinition<D> {
  const envelope: TenantEnvelope<D> = z.object({ storeId: StoreIdSchema, data: definition.data });
  const job = defineJob({
    queue: definition.queue,
    name: definition.name,
    payload: envelope,
    ...(definition.options === undefined ? {} : { options: definition.options }),
  });
  return Object.freeze({ ...job, data: definition.data });
}

/** What tenant jobs need of the unit of work; `UnitOfWork` provides it. */
export interface TenantUnits {
  readonly context: StoreContext;
  run<T>(context: StoreContext, fn: () => Promise<T>): Promise<T>;
}

/**
 * Enqueues a tenant job for the store of the open unit of work.
 *
 * @throws {InvariantError} outside a unit of work, or when the data does not match the schema.
 */
export async function enqueueTenantJob<D extends z.ZodType>(
  queue: JobQueue,
  units: Pick<TenantUnits, 'context'>,
  job: TenantJobDefinition<D>,
  data: z.input<D>,
  options: JobsOptions = {},
): Promise<string> {
  const { storeId } = units.context;
  // Verified boundary: TypeScript cannot resolve the envelope's type for a generic `D`; this is it.
  const envelope = { storeId, data } as z.input<TenantEnvelope<D>>;
  return enqueueJob(queue, job, envelope, options);
}

/**
 * The base of every processor of a tenant job. The dispatcher has validated the envelope;
 * `processInStore` runs in a unit of work of its store, with the job as the actor, and builds its
 * repositories from `UnitOfWork.scope`.
 */
export abstract class TenantJobProcessor<D extends z.ZodType> implements JobProcessor<
  TenantJobDefinition<D>
> {
  abstract readonly job: TenantJobDefinition<D>;
  readonly #units: TenantUnits;

  protected constructor(units: TenantUnits) {
    this.#units = units;
  }

  process(
    envelope: { readonly storeId: Uuid; readonly data: z.output<D> },
    context: JobContext,
  ): Promise<unknown> {
    const store: StoreContext = {
      storeId: envelope.storeId,
      actor: { kind: 'job', job: this.job.name, jobId: context.jobId },
    };
    return this.#units.run(store, () => this.processInStore(envelope.data, context));
  }

  protected abstract processInStore(data: z.output<D>, context: JobContext): Promise<unknown>;
}

/** Runs one step of a stepped job in a unit of work of the job's store, committed when it ends. */
export type StoreStep = <T>(fn: () => Promise<T>) => Promise<T>;

/**
 * The base of a tenant job that calls the network, such as object storage: it runs in no unit of
 * work of its own. `processSteps` reads and writes its store's tables only inside `inStore`, one
 * short unit per step, and calls the network between steps, never inside one. Row-level security
 * applies to every step, with the job as the actor.
 */
export abstract class SteppedTenantJobProcessor<D extends z.ZodType> implements JobProcessor<
  TenantJobDefinition<D>
> {
  abstract readonly job: TenantJobDefinition<D>;
  readonly #units: TenantUnits;

  protected constructor(units: TenantUnits) {
    this.#units = units;
  }

  process(
    envelope: { readonly storeId: Uuid; readonly data: z.output<D> },
    context: JobContext,
  ): Promise<unknown> {
    const store: StoreContext = {
      storeId: envelope.storeId,
      actor: { kind: 'job', job: this.job.name, jobId: context.jobId },
    };
    const inStore: StoreStep = (fn) => this.#units.run(store, fn);
    return this.processSteps(envelope.data, { store, inStore }, context);
  }

  protected abstract processSteps(
    data: z.output<D>,
    steps: { readonly store: StoreContext; readonly inStore: StoreStep },
    context: JobContext,
  ): Promise<unknown>;
}
