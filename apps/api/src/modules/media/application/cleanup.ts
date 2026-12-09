// The nightly cleanup of one store's media (P2.1.5), run by the worker in steps: it finds what to
// purge, deletes the files from storage outside any transaction, then deletes their rows; and it
// asks again for inspections whose job was lost. Usage counters already left deleted media when
// they were deleted, and abandoned or failed uploads never counted.
import { cleanupActionOf } from '../domain/cleanup.ts';
import type { InStore, MediaDependencies } from './ports.ts';

/** Records looked at per run; a store with more is finished on the following nights. */
const CLEANUP_BATCH = 500;

export interface CleanupResult {
  readonly purged: number;
  readonly reinspected: number;
}

export class CleanUpMedia {
  readonly #deps: MediaDependencies;

  constructor(deps: MediaDependencies) {
    this.#deps = deps;
  }

  async execute(inStore: InStore): Promise<CleanupResult> {
    const now = this.#deps.clock.now();
    const candidates = await inStore(() => this.#deps.media().cleanupCandidates(CLEANUP_BATCH));
    const purge = candidates.filter((media) => cleanupActionOf(media, now) === 'purge');
    const reinspect = candidates.filter((media) => cleanupActionOf(media, now) === 'reinspect');

    if (purge.length > 0) {
      // Files first: a row whose file is gone is purged again next time; never the reverse.
      await this.#deps.storage.remove(purge.map((media) => media.storageKey));
      await inStore(() => this.#deps.media().removeAll(purge.map((media) => media.id)));
    }
    if (reinspect.length > 0) {
      await inStore(async () => {
        for (const media of reinspect) await this.#deps.inspections.request(media.id);
      });
    }
    return { purged: purge.length, reinspected: reinspect.length };
  }
}
