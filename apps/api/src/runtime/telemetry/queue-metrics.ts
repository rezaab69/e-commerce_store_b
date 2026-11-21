// Queue depth and age (infrastructure §8; NFR-OBS-02), observed by the worker whenever metrics are
// collected: how many jobs each queue holds, by state, and how long its oldest waiting job has
// been due. Outcomes and durations come from BullMQ's own metrics (queue-telemetry.ts).
import type { BatchObservableResult, Meter } from '@opentelemetry/api';
import type { Clock } from '@sb/core';

/** The states whose job counts are observed. */
export const OBSERVED_STATES = ['waiting', 'prioritized', 'delayed', 'active', 'failed'] as const;

type ObservedState = (typeof OBSERVED_STATES)[number];

/** The part of a BullMQ `Queue` the gauges read. */
export interface ObservedQueue {
  readonly name: string;
  getJobCounts(...types: ObservedState[]): Promise<Readonly<Record<string, number>>>;
  /** Waiting jobs, oldest first. */
  getWaiting(
    start: number,
    end: number,
  ): Promise<readonly { readonly timestamp: number; readonly delay: number }[]>;
}

/**
 * Registers the gauges of `queues` on `meter` and returns a function that removes them. A queue
 * that cannot be read (Valkey unreachable) is reported to `onError` and observes nothing.
 */
export function observeQueues(
  meter: Meter,
  queues: readonly ObservedQueue[],
  clock: Clock,
  onError: (queue: string, error: unknown) => void,
): () => void {
  const jobs = meter.createObservableGauge('bullmq.queue.jobs', {
    unit: '{job}',
    description: 'Jobs in the queue, by state.',
  });
  const age = meter.createObservableGauge('sb.queue.oldest_waiting_job.age', {
    unit: 's',
    description: 'How long the oldest waiting job has been due; 0 when none waits.',
  });

  const observe = async (result: BatchObservableResult): Promise<void> => {
    await Promise.all(
      queues.map(async (queue) => {
        try {
          const [counts, waiting] = await Promise.all([
            queue.getJobCounts(...OBSERVED_STATES),
            queue.getWaiting(0, 0),
          ]);
          for (const state of OBSERVED_STATES) {
            result.observe(jobs, counts[state] ?? 0, {
              'bullmq.queue.name': queue.name,
              'bullmq.queue.jobs.state': state,
            });
          }
          const oldest = waiting[0];
          // A delayed job is due when its delay ends, not when it was added.
          const waitedMs =
            oldest === undefined ? 0 : clock.now().getTime() - (oldest.timestamp + oldest.delay);
          result.observe(age, Math.max(0, waitedMs) / 1_000, { 'bullmq.queue.name': queue.name });
        } catch (error) {
          onError(queue.name, error);
        }
      }),
    );
  };

  meter.addBatchObservableCallback(observe, [jobs, age]);
  return () => {
    meter.removeBatchObservableCallback(observe, [jobs, age]);
  };
}
