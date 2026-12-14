// Keeping the product index in step with the database (system architecture §11; P2.5.3–P2.5.5).
// Changes are queued in the store's own table by the subscriber, in the event's transaction, and
// indexed by the `search-index` queue's jobs, one at a time across the platform: each job reads in
// short units of work, writes to the engine between them, and removes the queued entries only once
// the engine has applied the write. A full reindex builds a new index beside the live one, which
// every write also goes to, and swaps the two at the end.
import type { Uuid } from '@sb/core';

import { PRODUCT_INDEX_SETTINGS } from '../domain/index-settings.ts';
import { buildProductDocument, type ProductDocument } from '../domain/product-document.ts';
import type { InStore, QueueEntry, QueueTargetKind, SearchDependencies } from './ports.ts';

/** Queued changes taken per pass of a sync. */
const QUEUE_BATCH = 200;
/** Products read and written per step: one engine request each. */
const PRODUCT_BATCH = 500;
/** Identifiers read from the engine per page. */
const ID_PAGE = 1_000;
/** Passes of one sync before it lets other stores' jobs go first. */
const SYNC_PASSES = 10;

export interface SyncOutcome {
  readonly indexed: number;
  readonly removed: number;
  /** Changes remain: the job runs again. */
  readonly more: boolean;
}

type CheckOutcome = 'consistent' | 'drift' | 'pending';

export interface CheckResult {
  readonly outcome: CheckOutcome;
  readonly database: number;
  readonly index: number;
}

export class ProductIndexing {
  readonly #deps: SearchDependencies;
  #ensured: Promise<void> | null = null;

  constructor(deps: SearchDependencies) {
    this.#deps = deps;
  }

  get productIndex(): string {
    return this.#deps.productIndex;
  }

  /** In the event's unit of work: queues the change, and asks for a sync once it commits. */
  async recordChange(kind: QueueTargetKind | 'variant', id: Uuid): Promise<boolean> {
    const targetId =
      kind === 'variant' ? await this.#deps.catalog.productOfVariant(id) : (id as Uuid | null);
    if (targetId === null) return false;
    await this.#deps
      .queue()
      .enqueue(kind === 'variant' ? 'product' : kind, targetId, this.#deps.clock.now());
    return true;
  }

  /** Indexes the store's queued changes, oldest first. */
  async sync(storeId: Uuid, inStore: InStore): Promise<SyncOutcome> {
    let indexed = 0;
    let removed = 0;
    for (let pass = 0; pass < SYNC_PASSES; pass += 1) {
      const entries = await inStore(() => this.#deps.queue().oldest(QUEUE_BATCH));
      if (entries.length === 0) return { indexed, removed, more: false };
      // First, since a collection's change is worked out from the index: there may be none yet.
      const indexes = await this.#indexes();
      const ids = await this.#productsOf(storeId, entries, inStore);
      const written = await this.#write(storeId, ids, inStore, indexes);
      indexed += written.indexed;
      removed += written.removed;
      await inStore(() => this.#deps.queue().remove(entries));
    }
    const left = await inStore(() => this.#deps.queue().count());
    return { indexed, removed, more: left > 0 };
  }

  /**
   * One page of a store's reindex in place, after `after`: the store's live products, written to
   * the live index (and to the index a full reindex is building). The next page starts after the
   * returned identifier; null when this was the last.
   */
  async reindexStorePage(
    storeId: Uuid,
    after: Uuid | null,
    inStore: InStore,
  ): Promise<{ readonly next: Uuid | null; readonly written: number }> {
    const ids = await inStore(() => this.#deps.catalog.idsAfter(after, PRODUCT_BATCH));
    const { indexed } = await this.#write(storeId, ids, inStore, await this.#indexes());
    return { next: ids.length < PRODUCT_BATCH ? null : (ids.at(-1) ?? null), written: indexed };
  }

  /** The end of a store's reindex: documents whose products are gone leave the live index. */
  async pruneStore(storeId: Uuid, inStore: InStore): Promise<number> {
    const { engine } = this.#deps;
    const indexes = await this.#indexes();
    const indexed: Uuid[] = [];
    for (let offset = 0; ; offset += ID_PAGE) {
      const page = await engine.documentIds(
        this.productIndex,
        storeId,
        {},
        {
          offset,
          limit: ID_PAGE,
        },
      );
      // Verified boundary: the index's primary keys are the products' UUIDs.
      indexed.push(...(page as Uuid[]));
      if (page.length < ID_PAGE) break;
    }
    const stale: string[] = [];
    for (let start = 0; start < indexed.length; start += PRODUCT_BATCH) {
      const chunk = indexed.slice(start, start + PRODUCT_BATCH);
      const live = await inStore(() => this.#deps.catalog.liveIds(chunk));
      stale.push(...chunk.filter((id) => !live.has(id)));
    }
    for (const index of indexes) await engine.remove(index, stale);
    return stale.length;
  }

  /**
   * The start of a full reindex: a new index named after `run`, with the settings of the code,
   * which every write goes to from now on. The flag that names it is also the reindex's lock: while
   * another run holds it, this one does not start (null). Indexes a reindex left behind are dropped.
   */
  async beginFullReindex(run: string): Promise<string | null> {
    const { engine, target } = this.#deps;
    const built = `${this.productIndex}_${run}`;
    const holder = await target.current();
    if (holder !== null && holder !== built) return null;
    await this.#ensureLive();
    for (const name of await engine.indexNames(`${this.productIndex}_`)) {
      if (name !== built) await engine.drop(name);
    }
    await engine.ensureIndex(built, PRODUCT_INDEX_SETTINGS);
    await target.set(built);
    return built;
  }

  /**
   * One page of one store into the index a full reindex is building; null once the run no longer
   * holds the flag (it expired, or a later run started), and its chain ends.
   */
  async fullReindexPage(
    storeId: Uuid,
    built: string,
    after: Uuid | null,
    inStore: InStore,
  ): Promise<{ readonly next: Uuid | null; readonly written: number } | null> {
    const { target } = this.#deps;
    if ((await target.current()) !== built) return null;
    // The flag outlives each page by its expiry: a reindex that died stops being written to.
    await target.set(built);
    const ids = await inStore(() => this.#deps.catalog.idsAfter(after, PRODUCT_BATCH));
    const { indexed } = await this.#write(storeId, ids, inStore, [built]);
    return { next: ids.length < PRODUCT_BATCH ? null : (ids.at(-1) ?? null), written: indexed };
  }

  /**
   * The end of a full reindex: the built index becomes the live one, and the old one goes. A run
   * that no longer holds the flag swaps nothing: its index is incomplete, and is dropped.
   */
  async finishFullReindex(built: string): Promise<boolean> {
    const { engine, target } = this.#deps;
    if ((await target.current()) !== built) {
      await engine.drop(built);
      return false;
    }
    await engine.swap(this.productIndex, built);
    await target.clear();
    await engine.drop(built);
    return true;
  }

  /**
   * Compares the store's live products with its documents (P2.5.5). Queued changes are asked for
   * again, since the job that should have taken them may have been lost; a store whose counts
   * differ with nothing queued has drifted.
   */
  async check(storeId: Uuid, inStore: InStore): Promise<CheckResult> {
    const { database, pending } = await inStore(async () => ({
      database: await this.#deps.catalog.count(),
      pending: await this.#deps.queue().count(),
    }));
    await this.#ensureLive();
    const index = await this.#deps.engine.count(this.productIndex, storeId);
    if (pending > 0) {
      await this.#deps.syncs.request(storeId);
      return { outcome: 'pending', database, index };
    }
    return { outcome: database === index ? 'consistent' : 'drift', database, index };
  }

  /** The live index, and the one a full reindex is building. */
  async #indexes(): Promise<readonly string[]> {
    await this.#ensureLive();
    const built = await this.#deps.target.current();
    return built === null ? [this.productIndex] : [this.productIndex, built];
  }

  #ensureLive(): Promise<void> {
    this.#ensured ??= this.#deps.engine
      .ensureIndex(this.productIndex, PRODUCT_INDEX_SETTINGS)
      .catch((error: unknown) => {
        this.#ensured = null;
        throw error;
      });
    return this.#ensured;
  }

  /** The products the entries name: products themselves, and every product of a collection. */
  async #productsOf(
    storeId: Uuid,
    entries: readonly QueueEntry[],
    inStore: InStore,
  ): Promise<readonly Uuid[]> {
    const ids = new Set<Uuid>();
    const collections: Uuid[] = [];
    for (const entry of entries) {
      if (entry.kind === 'product') ids.add(entry.targetId);
      else collections.push(entry.targetId);
    }
    if (collections.length === 0) return [...ids];
    // Only the products whose membership the index has wrong: those the collection holds whose
    // documents do not name it, and those whose documents name it that it no longer holds (it may
    // be gone). A member that changed otherwise is queued by its own event.
    const members = await inStore(async () => {
      const lists = new Map<Uuid, ReadonlySet<Uuid>>();
      for (const id of collections) {
        lists.set(id, new Set(await this.#deps.catalog.idsInCollection(id)));
      }
      return lists;
    });
    for (const collectionId of collections) {
      const held = members.get(collectionId) ?? new Set<Uuid>();
      const named = new Set<Uuid>();
      for (let offset = 0; ; offset += ID_PAGE) {
        const page = await this.#deps.engine.documentIds(
          this.productIndex,
          storeId,
          { collectionId },
          { offset, limit: ID_PAGE },
        );
        // Verified boundary: the index's primary keys are the products' UUIDs.
        for (const id of page) named.add(id as Uuid);
        if (page.length < ID_PAGE) break;
      }
      for (const id of held) if (!named.has(id)) ids.add(id);
      for (const id of named) if (!held.has(id)) ids.add(id);
    }
    return [...ids];
  }

  /** Writes the documents of `ids` to `indexes`: live products upserted, the rest removed. */
  async #write(
    storeId: Uuid,
    ids: readonly Uuid[],
    inStore: InStore,
    indexes: readonly string[],
  ): Promise<{ readonly indexed: number; readonly removed: number }> {
    let indexed = 0;
    let removed = 0;
    for (let start = 0; start < ids.length; start += PRODUCT_BATCH) {
      const chunk = ids.slice(start, start + PRODUCT_BATCH);
      const documents = await inStore(() => this.#documents(storeId, chunk));
      const present = new Set(documents.map(({ id }) => id));
      const gone = chunk.filter((id) => !present.has(id));
      for (const index of indexes) {
        if (documents.length > 0) await this.#deps.engine.upsert(index, documents);
        if (gone.length > 0) await this.#deps.engine.remove(index, gone);
      }
      indexed += documents.length;
      removed += gone.length;
    }
    return { indexed, removed };
  }

  async #documents(storeId: Uuid, ids: readonly Uuid[]): Promise<readonly ProductDocument[]> {
    const { catalog, availability, images } = this.#deps;
    const snapshots = await catalog.snapshots(ids);
    const forSale = await availability.forSale(
      snapshots.flatMap(({ variants }) => variants.map(({ id }) => id)),
    );
    const firstImages = snapshots.flatMap(({ mediaIds }) => mediaIds.slice(0, 1));
    const views = await images.views(firstImages);
    return snapshots.map((snapshot) => {
      const [mediaId] = snapshot.mediaIds;
      const view = mediaId === undefined ? undefined : views.get(mediaId);
      return buildProductDocument({
        ...snapshot,
        storeId,
        variants: snapshot.variants.map((variant) => ({
          ...variant,
          forSale: forSale.get(variant.id) ?? false,
        })),
        image:
          view === undefined
            ? null
            : {
                id: view.id,
                url: view.image?.thumbnailUrl ?? null,
                alt: view.alt,
                width: view.width,
                height: view.height,
              },
      });
    });
  }
}
