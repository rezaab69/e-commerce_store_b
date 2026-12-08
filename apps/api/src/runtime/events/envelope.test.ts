import { eventEnvelopeSchema, storeCreated, storeStatusChanged } from '@sb/contracts';
import { createUuidV7Generator, encodeTypeId, ID_PREFIXES, InvariantError } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { ControlTransaction } from '../database/control-transaction.ts';
import { envelopeOf } from './event-delivery.processor.ts';
import { recordEvent } from './record-event.ts';

const ids = createUuidV7Generator();
const storeUuid = ids.next();
const storeId = encodeTypeId(ID_PREFIXES.store, storeUuid);
const occurredAt = new Date('2026-12-08T10:00:00Z');

/** Captures what recordEvent inserts. */
function capturing(): { readonly rows: unknown[]; readonly transaction: ControlTransaction } {
  const rows: unknown[] = [];
  const transaction = {
    insert: () => ({
      values: (row: unknown) => {
        rows.push(row);
        return Promise.resolve();
      },
    }),
  } as unknown as ControlTransaction;
  return { rows, transaction };
}

describe('recordEvent', () => {
  it('writes an event of the catalog to the outbox, with its actor', async () => {
    const { rows, transaction } = capturing();
    const userId = ids.next();

    await recordEvent(transaction, storeStatusChanged, {
      aggregateId: storeUuid,
      storeId: storeUuid,
      actor: { type: 'user', id: userId },
      occurredAt,
      data: { storeId, from: 'trial', to: 'active' },
    });

    expect(rows).toEqual([
      {
        storeId: storeUuid,
        aggregateType: 'store',
        aggregateId: storeUuid,
        type: 'store.status_changed',
        version: 1,
        payload: { storeId, from: 'trial', to: 'active' },
        actorType: 'user',
        actorId: userId,
        occurredAt,
      },
    ]);
  });

  it('refuses data its contract does not allow, so no consumer receives it', async () => {
    const { rows, transaction } = capturing();

    await expect(
      recordEvent(transaction, storeCreated, {
        aggregateId: storeUuid,
        storeId: storeUuid,
        actor: { type: 'system', id: null },
        occurredAt,
        // A raw UUID where the contract wants a TypeID.
        data: { storeId: storeUuid, organizationId: storeUuid, handle: 'x' },
      }),
    ).rejects.toThrow(InvariantError);
    expect(rows).toEqual([]);
  });
});

describe('envelopeOf', () => {
  const row = {
    id: ids.next(),
    storeId: storeUuid,
    aggregateType: 'store',
    aggregateId: storeUuid,
    type: 'store.status_changed',
    version: 1,
    payload: { storeId, from: 'trial', to: 'active' },
    actorType: 'user',
    actorId: ids.next(),
    occurredAt,
    publishedAt: null,
    claimedUntil: null,
    publishedTo: null,
  };

  it('turns an outbox row into the envelope of its contract, with TypeIDs', () => {
    const envelope = eventEnvelopeSchema(storeStatusChanged).parse(envelopeOf(row));

    expect(envelope).toEqual({
      id: encodeTypeId(ID_PREFIXES.event, row.id as never),
      type: 'store.status_changed',
      version: 1,
      storeId,
      occurredAt: '2026-12-08T10:00:00.000Z',
      actor: { type: 'user', id: encodeTypeId(ID_PREFIXES.user, row.actorId as never) },
      data: { storeId, from: 'trial', to: 'active' },
    });
  });

  it('gives a system actor and an account-level event no identifier', () => {
    expect(envelopeOf({ ...row, storeId: null, actorType: 'system', actorId: null })).toMatchObject(
      {
        storeId: null,
        actor: { type: 'system', id: null },
      },
    );
  });
});
