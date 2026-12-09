// Where media is used (MED-003). Media is shown by other modules (products from P2-WP2; later
// collections and themes), which the media module must not import: each registers a counter here
// when it starts, through the media module's index. Deleting media asks every counter how often it
// is used and, once the merchant confirmed, has each release it in the same unit of work.
import type { Uuid } from '@sb/core';

import type { MediaReferences } from './ports.ts';

/** How one module uses media; both calls run in the current unit of work. */
export interface MediaReferenceCounter {
  /** How many of the module's things show the media. */
  usesOf(mediaId: Uuid): Promise<number>;
  /** Stops showing the media everywhere: it is being deleted. */
  release(mediaId: Uuid): Promise<void>;
}

export class MediaReferenceRegistry implements MediaReferences {
  readonly #counters: MediaReferenceCounter[] = [];

  register(counter: MediaReferenceCounter): void {
    this.#counters.push(counter);
  }

  async usesOf(mediaId: Uuid): Promise<number> {
    let uses = 0;
    for (const counter of this.#counters) uses += await counter.usesOf(mediaId);
    return uses;
  }

  async release(mediaId: Uuid): Promise<void> {
    for (const counter of this.#counters) await counter.release(mediaId);
  }
}
