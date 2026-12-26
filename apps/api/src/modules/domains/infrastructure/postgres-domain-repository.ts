// The `platform.domains` table (data model §3), written in the transaction of the caller.
import type { Uuid } from '@sb/core';
import { domains } from '@sb/db';
import { and, eq, inArray } from 'drizzle-orm';

import type { ControlTransaction } from '../../../runtime/database/control-transaction.ts';
import type { DomainRepository, NewDomain } from '../application/platform-domains.ts';

export class PostgresDomainRepository implements DomainRepository {
  async insert(transaction: ControlTransaction, domain: NewDomain): Promise<void> {
    await transaction.insert(domains).values({
      storeId: domain.storeId,
      hostname: domain.hostname,
      kind: domain.kind,
      isPrimary: domain.isPrimary,
      verificationStatus: domain.verificationStatus,
      tlsStatus: domain.tlsStatus,
      verifiedAt: domain.verifiedAt,
      createdAt: domain.now,
      updatedAt: domain.now,
    });
  }

  async primaryHostnames(
    transaction: ControlTransaction,
    storeIds: readonly Uuid[],
  ): Promise<ReadonlyMap<Uuid, string>> {
    const rows = await transaction
      .select({ storeId: domains.storeId, hostname: domains.hostname })
      .from(domains)
      .where(and(inArray(domains.storeId, [...storeIds]), eq(domains.isPrimary, true)));
    // Verified boundary: store_id holds the UUIDs this module was given.
    return new Map(rows.map((row) => [row.storeId as Uuid, row.hostname]));
  }

  async hasOwnDomain(transaction: ControlTransaction, storeId: Uuid): Promise<boolean> {
    const rows = await transaction
      .select({ id: domains.id })
      .from(domains)
      .where(
        and(
          eq(domains.storeId, storeId),
          eq(domains.kind, 'custom'),
          eq(domains.verificationStatus, 'verified'),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }
}
