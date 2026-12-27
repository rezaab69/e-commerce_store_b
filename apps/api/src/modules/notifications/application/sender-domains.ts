// A store's own sender address (NTF-003, P7.8.4): asked for by the merchant, proven by one DNS
// record, and used for the emails to shoppers from then on. The private half of its key is sealed,
// and opened only by the worker, for the email it signs.
import {
  type AppError,
  appError,
  type Clock,
  err,
  type IdGenerator,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';

import {
  afterLook,
  dkimRecord,
  dmarcRecord,
  keySeen,
  nextLookIn,
  senderAddress,
  type SenderState,
} from '../domain/sender-domain.ts';

export interface SealedKey {
  readonly ciphertext: Buffer;
  readonly keyId: string;
}

export interface SenderDomain extends SenderState {
  readonly id: Uuid;
  readonly address: string;
  readonly domain: string;
  readonly selector: string;
  readonly publicKey: string;
  /** Whether the domain has a DMARC policy; `null` until it was looked for. */
  readonly hasDmarc: boolean | null;
}

export interface SenderDomainRepository {
  /** `lock`: until the unit of work ends. */
  current(options?: { readonly lock: boolean }): Promise<SenderDomain | null>;
  privateKey(id: Uuid): Promise<SealedKey | null>;
  insert(sender: SenderDomain, key: SealedKey): Promise<void>;
  save(sender: SenderDomain): Promise<void>;
  delete(id: Uuid): Promise<void>;
}

export interface KeyPair {
  /** Base64 of the public key, as the DNS record has it. */
  readonly publicKey: string;
  /** PEM. */
  readonly privateKey: string;
}

/** Seals under the store and the sender: a key copied into another row does not open. */
export interface KeyVault {
  seal(storeId: Uuid, senderId: Uuid, privateKey: string): Promise<SealedKey>;
  open(storeId: Uuid, senderId: Uuid, sealed: SealedKey): Promise<string>;
}

export interface SenderDomainDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly senders: () => SenderDomainRepository;
  readonly vault: KeyVault;
  readonly makeKeys: () => Promise<KeyPair>;
  /** Asks the worker to look at DNS. */
  readonly requestLook: (senderId: Uuid) => Promise<void>;
  readonly platformDomains: readonly string[];
}

export class SenderDomains {
  readonly #deps: SenderDomainDependencies;

  constructor(deps: SenderDomainDependencies) {
    this.#deps = deps;
  }

  current(): Promise<SenderDomain | null> {
    return this.#deps.senders().current();
  }

  /** Another address at the same domain keeps the key, and with it what was proven. */
  async set(storeId: Uuid, input: string): Promise<Result<SenderDomain, AppError>> {
    const { clock, ids, makeKeys, platformDomains, requestLook, vault } = this.#deps;
    const wanted = senderAddress(input, platformDomains);
    if (!wanted.ok) return wanted;
    const senders = this.#deps.senders();
    const before = await senders.current({ lock: true });
    if (before?.domain === wanted.value.domain) {
      const changed = { ...before, address: wanted.value.address };
      await senders.save(changed);
      return ok(changed);
    }
    if (before !== null) await senders.delete(before.id);
    const id = ids.next();
    const { publicKey, privateKey } = await makeKeys();
    const now = clock.now();
    const sender: SenderDomain = {
      ...wanted.value,
      id,
      // Unlike any other key the domain has, also one of an earlier attempt.
      selector: `sb${id.slice(-12)}`,
      publicKey,
      hasDmarc: null,
      status: 'pending',
      problem: null,
      failingSince: null,
      verifiedAt: null,
      requestedAt: now,
      lastCheckedAt: null,
    };
    await senders.insert(sender, await vault.seal(storeId, id, privateKey));
    await requestLook(id);
    return ok(sender);
  }

  /** What was removed; `null` when there was none, which is what was asked for. */
  async remove(): Promise<SenderDomain | null> {
    const senders = this.#deps.senders();
    const sender = await senders.current({ lock: true });
    if (sender !== null) await senders.delete(sender.id);
    return sender;
  }

  /** The merchant has created the record, or says so. */
  async check(): Promise<Result<SenderDomain, AppError>> {
    const senders = this.#deps.senders();
    const sender = await senders.current({ lock: true });
    if (sender === null) return err(appError('conflict', 'No address was set yet.'));
    if (sender.status === 'verified' && sender.problem === null) {
      return err(appError('conflict', 'This address is verified already.'));
    }
    const now = this.#deps.clock.now();
    const asked: SenderDomain =
      sender.status === 'verified'
        ? sender
        : { ...sender, status: 'pending', failingSince: null, requestedAt: now };
    await senders.save(asked);
    await this.#deps.requestLook(sender.id);
    return ok(asked);
  }
}

/** The TXT records at a name, each in one piece; `null` when DNS did not answer. */
export type TextRecords = (name: string) => Promise<readonly string[] | null>;

export interface LookDependencies {
  readonly clock: Clock;
  readonly senders: () => SenderDomainRepository;
  readonly records: TextRecords;
}

/** The worker's look at DNS, with no unit of work open while it asks. */
export class LookAtSenderDomain {
  readonly #deps: LookDependencies;

  constructor(deps: LookDependencies) {
    this.#deps = deps;
  }

  /**
   * How long until the next look; `null` for none.
   *
   * @param senderId the one that was asked for; the store's own of now when absent.
   */
  async run(
    inStore: <T>(fn: () => Promise<T>) => Promise<T>,
    senderId?: Uuid,
  ): Promise<{ readonly status: SenderDomain['status'] | 'gone'; readonly next: number | null }> {
    const { clock, records, senders } = this.#deps;
    const sender = await inStore(() => senders().current());
    if (sender === null || (senderId !== undefined && sender.id !== senderId)) {
      return { status: 'gone', next: null };
    }
    const [keys, policies] = await Promise.all([
      records(dkimRecord(sender).name),
      records(dmarcRecord(sender.domain).name),
    ]);
    const seen = keySeen(keys, sender.publicKey);
    return inStore(async () => {
      const now = clock.now();
      const current = await senders().current({ lock: true });
      // Removed, or made anew, while DNS was asked.
      if (current?.id !== sender.id) return { status: 'gone', next: null };
      const after: SenderDomain = {
        ...current,
        ...afterLook(current, seen, now),
        hasDmarc:
          policies === null
            ? current.hasDmarc
            : policies.some((policy) => /^v=DMARC1\s*;/i.test(policy.trim())),
      };
      await senders().save(after);
      return { status: after.status, next: nextLookIn(after, now) };
    });
  }
}
