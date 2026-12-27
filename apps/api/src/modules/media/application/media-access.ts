// Media for other modules (MED-003): a product shows images of the library. They read media only
// through this, in their own unit of work, never the media tables.
import type { Uuid } from '@sb/core';

import type { MediaDependencies } from './ports.ts';
import { type MediaView, mediaView } from './views.ts';

/** A file of the library as it was uploaded, and where it is kept. */
export interface MediaFile {
  readonly id: Uuid;
  readonly filename: string;
  readonly key: string;
}

export class MediaAccess {
  readonly #deps: MediaDependencies;

  constructor(deps: MediaDependencies) {
    this.#deps = deps;
  }

  /**
   * The ready images among `ids`, with their delivery URLs, locked against deletion until the unit
   * ends: what a module may start to show. An identifier missing from the answer is not one.
   */
  async usableImages(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, MediaView>> {
    const records = await this.#deps.media().lockReady([...new Set(ids)]);
    return new Map(records.map((record) => [record.id, mediaView(record, this.#deps.images)]));
  }

  /** The files that are ready, after `after`, in the order of their identifiers (P7.6.2). */
  async filesPage(
    after: Uuid | null,
    limit: number,
  ): Promise<{ readonly files: readonly MediaFile[]; readonly last: Uuid | null }> {
    const records = await this.#deps.media().readyAfter(after, limit);
    return {
      files: records.map(({ filename, id, storageKey }) => ({ id, filename, key: storageKey })),
      last: records.length < limit ? null : (records.at(-1)?.id ?? null),
    };
  }

  /** The media of `ids` that is not deleted, with delivery URLs where ready. */
  async views(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, MediaView>> {
    if (ids.length === 0) return new Map();
    const records = await this.#deps.media().findMany([...new Set(ids)]);
    return new Map(records.map((record) => [record.id, mediaView(record, this.#deps.images)]));
  }
}
