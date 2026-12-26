// The free address of every store, `<handle>.<STORES_DOMAIN>` (DOM-001; infrastructure §5). It is
// covered by the wildcard certificate of the stores domain, so it is verified and served from the
// moment it exists; custom domains (P5-WP7) go through verification instead.
import type { Uuid } from '@sb/core';

import type { ControlTransaction } from '../../../runtime/database/control-transaction.ts';

export interface NewDomain {
  readonly storeId: Uuid;
  readonly hostname: string;
  readonly kind: 'platform' | 'custom';
  readonly isPrimary: boolean;
  readonly verificationStatus: 'pending' | 'verified' | 'failed';
  readonly tlsStatus: 'pending' | 'active' | 'failed';
  readonly verifiedAt: Date | null;
  readonly now: Date;
}

export interface DomainRepository {
  insert(transaction: ControlTransaction, domain: NewDomain): Promise<void>;
  primaryHostnames(
    transaction: ControlTransaction,
    storeIds: readonly Uuid[],
  ): Promise<ReadonlyMap<Uuid, string>>;
  /** Whether the store has a domain of its own that is verified. */
  hasOwnDomain(transaction: ControlTransaction, storeId: Uuid): Promise<boolean>;
}

export class PlatformDomains {
  readonly #repository: DomainRepository;
  readonly #storesDomain: string;

  constructor(repository: DomainRepository, storesDomain: string) {
    this.#repository = repository;
    this.#storesDomain = storesDomain;
  }

  /** Registers the store's platform hostname in the caller's transaction, and returns it. */
  async register(
    transaction: ControlTransaction,
    store: { readonly storeId: Uuid; readonly handle: string; readonly now: Date },
  ): Promise<string> {
    const hostname = `${store.handle}.${this.#storesDomain}`;
    await this.#repository.insert(transaction, {
      storeId: store.storeId,
      hostname,
      kind: 'platform',
      isPrimary: true,
      verificationStatus: 'verified',
      tlsStatus: 'active',
      verifiedAt: store.now,
      now: store.now,
    });
    return hostname;
  }

  /** Whether the merchant connected a domain of their own (the setup guide, TEN-008). */
  hasOwnDomain(transaction: ControlTransaction, storeId: Uuid): Promise<boolean> {
    return this.#repository.hasOwnDomain(transaction, storeId);
  }

  /** The hostname each store is served at. */
  async primaryHostnames(
    transaction: ControlTransaction,
    storeIds: readonly Uuid[],
  ): Promise<ReadonlyMap<Uuid, string>> {
    if (storeIds.length === 0) return new Map();
    return this.#repository.primaryHostnames(transaction, storeIds);
  }
}
