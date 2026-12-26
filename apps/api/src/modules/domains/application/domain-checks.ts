// The worker's look at domains that are due (P5.7.2, P5.7.4): new ones until their records appear,
// verified ones every day. DNS and the edge are asked with no transaction open; what they said is
// then weighed in the store's own unit of work, against the domain as it is by then.
import type { Clock, Uuid } from '@sb/core';

import { afterCheck, type Observation } from '../domain/connection.ts';
import type { CustomDomainDependencies, CustomDomains, StoreDomain } from './custom-domains.ts';
import type { DomainProvider } from './domain-provider.ts';

/** Domains looked at per run; the next run, a minute later, takes the rest. */
const CHECKS_PER_RUN = 50;
/** Looked at at once: most of the time is spent waiting for DNS servers. */
const AT_ONCE = 10;

export type DueDomain = Pick<StoreDomain, 'id' | 'storeId' | 'hostname'> & {
  readonly token: string;
};

export interface DueDomains {
  /**
   * Takes up to `limit` domains whose look is due, so that no other worker takes them for a while;
   * should this one stop half-way, they are due again after that.
   */
  claim(now: Date, limit: number): Promise<readonly DueDomain[]>;
}

export interface DomainCheckDependencies {
  readonly clock: Clock;
  readonly due: DueDomains;
  readonly provider: DomainProvider;
  readonly inStore: <T>(storeId: Uuid, fn: () => Promise<T>) => Promise<T>;
  readonly domains: CustomDomainDependencies['domains'];
  readonly events: CustomDomainDependencies['events'];
  readonly custom: Pick<CustomDomains, 'fallBack'>;
  /** A look that failed for a reason of the platform's own. */
  readonly onFailure: (error: unknown, domain: DueDomain) => void;
}

export class DomainChecks {
  readonly #deps: DomainCheckDependencies;

  constructor(dependencies: DomainCheckDependencies) {
    this.#deps = dependencies;
  }

  async run(): Promise<{ readonly checked: number }> {
    const { clock, due, onFailure } = this.#deps;
    const waiting = [...(await due.claim(clock.now(), CHECKS_PER_RUN))];
    const checked = waiting.length;
    const work = async () => {
      for (let domain = waiting.shift(); domain !== undefined; domain = waiting.shift()) {
        try {
          await this.#check(domain);
        } catch (error) {
          onFailure(error, domain);
        }
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, work));
    return { checked };
  }

  async #check(domain: DueDomain): Promise<void> {
    const { provider, inStore } = this.#deps;
    const ownership = await provider.ownership(domain.hostname, domain.token);
    // A name whose owner is not proven is not looked at further: the edge would get it a
    // certificate.
    const edge = ownership === 'proven' ? await provider.inspect(domain.hostname) : null;
    await inStore(domain.storeId, () => this.#record(domain, { ownership, edge }));
  }

  async #record(
    { id, token }: DueDomain,
    seen: Omit<Observation, 'verifiedElsewhere'>,
  ): Promise<void> {
    const { clock, domains, events, custom } = this.#deps;
    const before = await domains.lock(id);
    // Removed, or added anew, while DNS was asked.
    // nosemgrep: ajinabraham.njsscan.crypto.timing_attack_node.node_timing_attack -- whether the row was made anew; both come from this database, no caller sends one
    if (before?.token !== token) return;
    const now = clock.now();
    const verifiedElsewhere =
      before.verification !== 'verified' && (await domains.verifiedElsewhere(before.hostname));
    const after = { ...before, ...afterCheck(before, { ...seen, verifiedElsewhere }, now) };
    await domains.save({ ...after, lastCheckedAt: now }, now);
    if (before.isPrimary && !after.isPrimary) await custom.fallBack();
    if (before.verification !== 'verified' && after.verification === 'verified') {
      await events.verified(after, now);
    }
    if (before.verification === 'verified' && after.verification !== 'verified') {
      await events.removed(after, now);
    }
  }
}
