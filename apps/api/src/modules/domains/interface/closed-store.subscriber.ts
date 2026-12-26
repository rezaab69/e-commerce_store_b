import { type EventEnvelope, storeStatusChanged } from '@sb/contracts';

import type { EventSubscriber } from '../../../runtime/events/subscriber.ts';
import type { CustomDomains } from '../application/custom-domains.ts';

/** Releases the domains of a store that closed, so that another store can connect them (DOM-004). */
export class ClosedStoreDomainsSubscriber implements EventSubscriber {
  readonly name = 'domains.release_closed';
  readonly events = [storeStatusChanged];
  readonly #domains: Pick<CustomDomains, 'releaseAll'>;

  constructor(domains: Pick<CustomDomains, 'releaseAll'>) {
    this.#domains = domains;
  }

  async handle(event: EventEnvelope): Promise<void> {
    const { to } = storeStatusChanged.data.parse(event.data);
    if (to === 'closed') await this.#domains.releaseAll();
  }
}
