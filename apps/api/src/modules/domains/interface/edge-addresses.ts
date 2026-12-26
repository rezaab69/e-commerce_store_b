// Where merchants' records lead, kept in memory: the addresses come from DNS, and a request must not
// wait for DNS with its transaction open. They are asked for at start and again every few minutes;
// what was found last stays while DNS does not answer.
import type { OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

import type { DomainProvider, EdgeAddress } from '../application/domain-provider.ts';

const REFRESH_MS = 5 * 60_000;

export class EdgeAddresses implements OnApplicationBootstrap, OnApplicationShutdown {
  readonly #provider: Pick<DomainProvider, 'edge'>;
  #current: EdgeAddress;
  #timer: NodeJS.Timeout | undefined;

  constructor(provider: Pick<DomainProvider, 'edge'>, target: string) {
    this.#provider = provider;
    this.#current = { hostname: target, addresses: [] };
  }

  current(): EdgeAddress {
    return this.#current;
  }

  async refresh(): Promise<void> {
    const edge = await this.#provider.edge();
    if (edge.addresses.length > 0) this.#current = edge;
  }

  onApplicationBootstrap(): void {
    // A provider answers with no addresses rather than failing; start does not wait for DNS.
    const refresh = () => {
      this.refresh().catch(() => undefined);
    };
    refresh();
    this.#timer = setInterval(refresh, REFRESH_MS);
    this.#timer.unref();
  }

  onApplicationShutdown(): void {
    clearInterval(this.#timer);
  }
}
