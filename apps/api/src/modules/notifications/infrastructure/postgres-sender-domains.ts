// `tenant.sender_domains` (data model §7) in the open unit of work of a store: one per store.
import type { Uuid } from '@sb/core';
import { senderDomains } from '@sb/db';
import { and, eq } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type {
  SealedKey,
  SenderDomain,
  SenderDomainRepository,
} from '../application/sender-domains.ts';

/** Everything but the private key, which is read alone and only to sign an email. */
const COLUMNS = {
  id: senderDomains.id,
  address: senderDomains.address,
  domain: senderDomains.domain,
  selector: senderDomains.selector,
  publicKey: senderDomains.publicKey,
  hasDmarc: senderDomains.hasDmarc,
  status: senderDomains.status,
  problem: senderDomains.problem,
  failingSince: senderDomains.failingSince,
  verifiedAt: senderDomains.verifiedAt,
  requestedAt: senderDomains.requestedAt,
  lastCheckedAt: senderDomains.lastCheckedAt,
};

class PostgresSenderDomains extends TenantRepository implements SenderDomainRepository {
  #is(id: Uuid) {
    return and(this.ofStore(senderDomains.storeId), eq(senderDomains.id, id));
  }

  async current({ lock } = { lock: false }): Promise<SenderDomain | null> {
    const query = this.tx
      .select(COLUMNS)
      .from(senderDomains)
      .where(this.ofStore(senderDomains.storeId));
    const [row] = await (lock ? query.for('update') : query);
    // Verified boundary: the identifier is a UUID column.
    return row === undefined ? null : { ...row, id: row.id as Uuid };
  }

  async privateKey(id: Uuid): Promise<SealedKey | null> {
    const [row] = await this.tx
      .select({ ciphertext: senderDomains.privateKeyEncrypted, keyId: senderDomains.privateKeyId })
      .from(senderDomains)
      .where(this.#is(id));
    return row ?? null;
  }

  async insert(sender: SenderDomain, key: SealedKey): Promise<void> {
    await this.tx.insert(senderDomains).values({
      ...sender,
      storeId: this.storeId,
      privateKeyEncrypted: key.ciphertext,
      privateKeyId: key.keyId,
      createdAt: sender.requestedAt,
    });
  }

  async save({ id, ...sender }: SenderDomain): Promise<void> {
    await this.tx.update(senderDomains).set(sender).where(this.#is(id));
  }

  async delete(id: Uuid): Promise<void> {
    await this.tx.delete(senderDomains).where(this.#is(id));
  }
}

export const senderDomainsOf =
  (units: UnitOfWork): (() => SenderDomainRepository) =>
  () =>
    new PostgresSenderDomains(units.scope);
