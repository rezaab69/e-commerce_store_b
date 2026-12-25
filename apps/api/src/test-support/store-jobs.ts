// What the tests of job processors and event subscribers run them in: units of work that are only
// counted, the context the worker gives a job, and an event as the relay delivers it.
import type { EventEnvelope } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';

import type { UnitOfWork } from '../runtime/database/unit-of-work.ts';
import type { JobContext } from '../runtime/queue/worker-host.ts';
import type { StoreContext } from '../runtime/tenant/store-context.ts';

export const STORE = '0193a9c4-1a2b-7c3d-8e4f-0000000000a1' as Uuid;
export const EVENT = '0193a9c4-1a2b-7c3d-8e4f-0000000000e1' as Uuid;

/** Runs each unit at once; `state.units` is how many there were. */
export function countedUnits(): { readonly state: { units: number }; readonly units: UnitOfWork } {
  const state = { units: 0 };
  let context: StoreContext = { storeId: STORE, actor: { kind: 'system', task: 'test' } };
  const units = {
    get context() {
      return context;
    },
    run: <T>(store: StoreContext, fn: () => Promise<T>): Promise<T> => {
      context = store;
      state.units += 1;
      return fn();
    },
  };
  // Verified boundary of the tests: what processors use of a unit of work.
  return { state, units: units as unknown as UnitOfWork };
}

/** A job put off with `retryLater` rejects with how long. */
export const jobContext = (deferrals = 0): JobContext => ({
  jobId: '1',
  attempt: 1,
  deferrals,
  retryLater: (delayMs) => Promise.reject(new Error(`later: ${String(delayMs)}`)),
});

export const eventOf = (type: string, data: Record<string, unknown>): EventEnvelope => ({
  id: encodeTypeId(ID_PREFIXES.event, EVENT),
  type,
  version: 1,
  storeId: encodeTypeId(ID_PREFIXES.store, STORE),
  occurredAt: '2026-12-22T10:00:00.000Z',
  actor: { type: 'system', id: null },
  data,
});
