// The event catalog (API design §11.2): the events emitted so far. Each event is added here, with
// its payload schema, by the work package that first emits it.
import { z } from 'zod';

import { typeIdSchema } from '../ids.ts';
import { STORE_STATUSES } from '../tenancy.ts';
import { defineEvent, type EventDefinition } from './envelope.ts';

/** A store was registered and provisioned (P1-WP2). */
export const storeCreated = defineEvent({
  type: 'store.created',
  version: 1,
  aggregate: 'store',
  data: z.object({
    storeId: typeIdSchema('store'),
    organizationId: typeIdSchema('organization'),
    handle: z.string(),
  }),
});

/** A lifecycle transition (system architecture §7.7). */
export const storeStatusChanged = defineEvent({
  type: 'store.status_changed',
  version: 1,
  aggregate: 'store',
  data: z.object({
    storeId: typeIdSchema('store'),
    from: z.enum(STORE_STATUSES),
    to: z.enum(STORE_STATUSES),
  }),
});

export const EVENT_CATALOG: readonly EventDefinition[] = Object.freeze([
  storeCreated,
  storeStatusChanged,
]);

/** The definition of `type` at `version`, if the catalog has it. */
export function eventDefinition(type: string, version: number): EventDefinition | undefined {
  return EVENT_CATALOG.find((event) => event.type === type && event.version === version);
}
