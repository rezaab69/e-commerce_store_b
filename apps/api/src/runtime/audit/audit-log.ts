// The audit log (security §12; IDN-007): who did what to which resource, when and from where, with
// a summary of the change and no secrets. A store's entries go to `tenant.audit_logs` in the
// unit of work of the change; organization-, account- and platform-level entries go to
// `platform.audit_logs` in the transaction of the change. Either way an entry exists exactly when
// its change was committed. The request's address, user agent and identifier are added here.
import type { Uuid } from '@sb/core';
import { platformAuditLogs, storeAuditLogs } from '@sb/db';

import { currentCorrelation } from '../correlation.ts';
import type { ControlTransaction } from '../database/control-transaction.ts';
import { TenantRepository } from '../database/tenant-repository.ts';
import { currentOrigin } from './request-origin.ts';

type AuditActorType = 'user' | 'staff' | 'app' | 'system' | 'anonymous';

export interface AuditActor {
  readonly type: AuditActorType;
  /** Null for the system and for nobody signed in. */
  readonly id: Uuid | null;
}

/** A JSON value of a summary: what changed, never a secret. */
type AuditValue = string | number | boolean | null | readonly AuditValue[];

export type AuditSummary = Readonly<Record<string, AuditValue>>;

export interface AuditEntry {
  /** `<resource>.<past-tense verb>`, such as `member.removed`. */
  readonly action: string;
  readonly actor: AuditActor;
  readonly resourceType: string;
  readonly resourceId: Uuid | null;
  readonly summary?: AuditSummary;
  readonly occurredAt: Date;
}

export interface PlatformAuditEntry extends AuditEntry {
  readonly organizationId: Uuid | null;
  /** The store concerned, when there is one. */
  readonly storeId: Uuid | null;
}

/** The columns every entry shares, with the request's origin and identifier. */
function columnsOf(entry: AuditEntry) {
  const origin = currentOrigin();
  return {
    occurredAt: entry.occurredAt,
    actorType: entry.actor.type,
    actorId: entry.actor.id,
    action: entry.action,
    resourceType: entry.resourceType,
    resourceId: entry.resourceId,
    summary: entry.summary ?? {},
    ip: origin.ip ?? null,
    userAgent: origin.userAgent?.slice(0, 512) ?? null,
    requestId: currentCorrelation().requestId ?? null,
  };
}

/** Records an organization-, account- or platform-level entry in the transaction of the change. */
export async function recordPlatformAudit(
  transaction: ControlTransaction,
  entry: PlatformAuditEntry,
): Promise<void> {
  await transaction.insert(platformAuditLogs).values({
    ...columnsOf(entry),
    organizationId: entry.organizationId,
    storeId: entry.storeId,
  });
}

/** The store's trail, in the unit of work of the change; build it from `UnitOfWork.scope`. */
export class StoreAuditLog extends TenantRepository {
  async record(entry: AuditEntry): Promise<void> {
    await this.tx.insert(storeAuditLogs).values({ ...columnsOf(entry), storeId: this.storeId });
  }
}
