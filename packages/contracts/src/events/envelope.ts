// Domain events as contracts (API design §11.1): each type and version has a payload schema, and
// every event travels in the same envelope. The outbox stores the payload in this shape, the relay
// publishes it, consumers validate it, and from P8 outbound webhooks send it as it is.
import { type IdEntity, invariant } from '@sb/core';
import { z } from 'zod';

import { typeIdSchema } from '../ids.ts';

/** Who caused an event: a person, an app, or the platform itself (`system`, with no identifier). */
export const EVENT_ACTOR_TYPES = ['user', 'staff', 'app', 'system', 'shopper'] as const;

export type EventActorType = (typeof EVENT_ACTOR_TYPES)[number];

export const EventActor = z.object({
  type: z.enum(EVENT_ACTOR_TYPES),
  /** A TypeID, or null for the system. */
  id: z.string().nullable(),
});

export type EventActor = z.output<typeof EventActor>;

export interface EventDefinitionInput<T extends string, D extends z.ZodObject> {
  /** `<aggregate>.<past-tense verb>`, for example `order.placed`. */
  readonly type: T;
  /** A new version is a new definition; consumers name the versions they understand. */
  readonly version: number;
  /** The entity whose events keep their order (system architecture §10.2). */
  readonly aggregate: IdEntity;
  /** Identifiers and the few fields consumers almost always need (API design §11.1). */
  readonly data: D;
}

export type EventDefinition<
  T extends string = string,
  D extends z.ZodObject = z.ZodObject,
> = Readonly<EventDefinitionInput<T, D>>;

const EVENT_TYPE = /^[a-z][a-z_]*\.[a-z][a-z_]*$/;

export function defineEvent<const T extends string, D extends z.ZodObject>(
  definition: EventDefinitionInput<T, D>,
): EventDefinition<T, D> {
  invariant(
    EVENT_TYPE.test(definition.type),
    `Event ${definition.type}: the type must be <aggregate>.<past-tense verb>`,
  );
  invariant(
    Number.isInteger(definition.version) && definition.version > 0,
    `Event ${definition.type}: the version must be a positive integer`,
  );
  return Object.freeze({ ...definition });
}

/** The schema of the envelope of one event type and version. */
export type EventEnvelopeSchema<T extends string, D extends z.ZodObject> = z.ZodObject<{
  id: z.ZodString;
  type: z.ZodLiteral<T>;
  version: z.ZodLiteral<number>;
  storeId: z.ZodNullable<z.ZodString>;
  occurredAt: z.ZodISODateTime;
  actor: typeof EventActor;
  data: D;
}>;

/** The envelope of one type and version (API design §11.1). */
export function eventEnvelopeSchema<T extends string, D extends z.ZodObject>(
  definition: EventDefinition<T, D>,
): EventEnvelopeSchema<T, D> {
  return z.object({
    id: typeIdSchema('event'),
    type: z.literal(definition.type),
    version: z.literal(definition.version),
    /** The store the event concerns; null for account-level events. */
    storeId: typeIdSchema('store').nullable(),
    occurredAt: z.iso.datetime(),
    actor: EventActor,
    data: definition.data,
  });
}

export type EventEnvelope<E extends EventDefinition = EventDefinition> = z.output<
  EventEnvelopeSchema<E['type'], E['data']>
>;

export type EventData<E extends EventDefinition> = z.output<E['data']>;
