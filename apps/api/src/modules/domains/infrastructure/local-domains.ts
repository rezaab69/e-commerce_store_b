// The stand-in for the edge on a developer's machine and in tests (P5.7.1): names under `.localhost`
// lead to this machine in every browser, so they are connected at once, without DNS or
// certificates. What a merchant can get wrong is tried with names that begin with `unproven.`,
// `mismatched.` or `unrouted.`.
import type { DomainProvider, EdgeAddress } from '../application/domain-provider.ts';
import type { Observation } from '../domain/connection.ts';

export class LocalDomains implements DomainProvider {
  readonly #target: string;

  constructor(target: string) {
    this.#target = target;
  }

  edge(): Promise<EdgeAddress> {
    return Promise.resolve({ hostname: this.#target, addresses: ['127.0.0.1'] });
  }

  ownership(hostname: string): Promise<Observation['ownership']> {
    if (hostname.startsWith('unproven.')) return Promise.resolve('missing');
    return Promise.resolve(hostname.startsWith('mismatched.') ? 'mismatch' : 'proven');
  }

  inspect(hostname: string): Promise<NonNullable<Observation['edge']>> {
    return Promise.resolve(
      hostname.startsWith('unrouted.')
        ? { routed: false, certificate: 'pending' }
        : { routed: true, certificate: 'active' },
    );
  }
}
