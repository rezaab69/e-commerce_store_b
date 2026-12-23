import { InvariantError } from '@sb/core';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { EVENT_CATALOG, eventDefinition, storeCreated, storeStatusChanged } from './catalog.ts';
import { defineEvent, eventEnvelopeSchema } from './envelope.ts';

const envelope = {
  id: 'evt_01jd2m4q7r8s9t0v1w2x3y4z5a',
  type: 'store.created',
  version: 1,
  storeId: 'store_01jcz7k2n4p6q8r0s2t4v6w8xy',
  occurredAt: '2026-11-15T10:24:31.123Z',
  actor: { type: 'user', id: 'usr_01jd2m3n5p7q9r1s3t5v7w9xyz' },
  data: {
    storeId: 'store_01jcz7k2n4p6q8r0s2t4v6w8xy',
    organizationId: 'org_01jcz7k2n4p6q8r0s2t4v6w8xy',
    handle: 'northwind',
  },
};

describe('defineEvent (API design §11)', () => {
  it('names an event <aggregate>.<past-tense verb>, with a positive version', () => {
    const data = z.object({});

    expect(() =>
      defineEvent({ type: 'Store created', version: 1, aggregate: 'store', data }),
    ).toThrow(InvariantError);
    expect(() =>
      defineEvent({ type: 'store.created', version: 0, aggregate: 'store', data }),
    ).toThrow(/version/);
    expect(
      defineEvent({ type: 'store.created', version: 2, aggregate: 'store', data }).version,
    ).toBe(2);
  });

  it('validates the envelope and the payload of its version', () => {
    const schema = eventEnvelopeSchema(storeCreated);

    expect(schema.safeParse(envelope).success).toBe(true);
    expect(schema.safeParse({ ...envelope, version: 2 }).success).toBe(false);
    expect(schema.safeParse({ ...envelope, id: 'store_01jd2m4q7r8s9t0v1w2x3y4z5a' }).success).toBe(
      false,
    );
    expect(schema.safeParse({ ...envelope, data: { handle: 'northwind' } }).success).toBe(false);
    expect(schema.safeParse({ ...envelope, storeId: null }).success).toBe(true);
    expect(schema.safeParse({ ...envelope, actor: { type: 'system', id: null } }).success).toBe(
      true,
    );
  });
});

describe('the event catalog (API design §11.2)', () => {
  it('holds each type and version once, and finds them', () => {
    const keys = EVENT_CATALOG.map(({ type, version }) => `${type}@${String(version)}`);

    expect(new Set(keys).size).toBe(keys.length);
    expect(eventDefinition('store.status_changed', 1)).toBe(storeStatusChanged);
    expect(eventDefinition('store.status_changed', 9)).toBeUndefined();
    expect(eventDefinition('order.unheard_of', 1)).toBeUndefined();
  });

  it('describes a lifecycle transition by its two statuses', () => {
    const data = { storeId: envelope.storeId, from: 'trial', to: 'active' };

    expect(storeStatusChanged.data.parse(data)).toEqual(data);
    expect(storeStatusChanged.data.safeParse({ ...data, to: 'gone' }).success).toBe(false);
  });
});
