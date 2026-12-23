// `tenant.policies` (data model §8), in the open unit of work of a store, and `policy.updated` into
// its outbox.
import { policyUpdated } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, invariant, type Uuid } from '@sb/core';
import { policies } from '@sb/db';
import { and, eq } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { recordEvent } from '../../../runtime/events/record-event.ts';
import type { PolicyDependencies, PolicyRepository } from '../application/policies.ts';
import type { Policy, PolicyType } from '../domain/policies.ts';

const COLUMNS = {
  type: policies.type,
  bodyHtml: policies.bodyHtml,
  version: policies.version,
  updatedAt: policies.updatedAt,
};

class PostgresPolicies extends TenantRepository implements PolicyRepository {
  list(): Promise<readonly Policy[]> {
    return this.tx.select(COLUMNS).from(policies).where(this.ofStore(policies.storeId));
  }

  async find(type: PolicyType): Promise<Policy | null> {
    const [row] = await this.tx
      .select(COLUMNS)
      .from(policies)
      .where(and(this.ofStore(policies.storeId), eq(policies.type, type)));
    return row ?? null;
  }

  async insert(
    id: Uuid,
    policy: Pick<Policy, 'type' | 'bodyHtml' | 'version'>,
    now: Date,
  ): Promise<Uuid | null> {
    const inserted = await this.tx
      .insert(policies)
      .values({ ...policy, id, storeId: this.storeId, createdAt: now, updatedAt: now })
      .onConflictDoNothing({ target: [policies.storeId, policies.type] })
      .returning({ id: policies.id });
    return inserted.length === 0 ? null : id;
  }

  async update(
    type: PolicyType,
    bodyHtml: string,
    expectedVersion: number,
    now: Date,
  ): Promise<Uuid | null> {
    const [row] = await this.tx
      .update(policies)
      .set({ bodyHtml, version: expectedVersion + 1, updatedAt: now })
      .where(
        and(
          this.ofStore(policies.storeId),
          eq(policies.type, type),
          eq(policies.version, expectedVersion),
        ),
      )
      .returning({ id: policies.id });
    // Verified boundary: identifiers are the UUIDs the database holds.
    return row === undefined ? null : (row.id as Uuid);
  }
}

export function policyRepositoryOf(units: Pick<UnitOfWork, 'scope'>): () => PolicyRepository {
  return () => new PostgresPolicies(units.scope);
}

export function outboxPolicyEvents(units: UnitOfWork): PolicyDependencies['events'] {
  return {
    async updated({ id, type }, occurredAt) {
      const transaction = units.controlTransaction();
      invariant(transaction !== undefined, 'Policy events are recorded in a unit of work');
      const { storeId, actor } = units.context;
      await recordEvent(transaction, policyUpdated, {
        aggregateId: id,
        storeId,
        actor:
          actor.kind === 'user' ? { type: 'user', id: actor.userId } : { type: 'system', id: null },
        occurredAt,
        data: { policyId: encodeTypeId(ID_PREFIXES.policy, id), policyType: type },
      });
    },
  };
}
