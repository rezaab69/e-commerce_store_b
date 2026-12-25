// The collection use cases (CAT-004, CAT-005; API design §10.2). They run in the store's unit of
// work, which the tenant interceptor opened after checking `collections:read`, `collections:write`
// or `collections:delete`. A collection is one versioned resource; a manual collection's products
// are part of it. Each change records its `collection.*` event in the same unit. An automated
// collection's products are matched by the worker (`collection-membership.ts`): a change of its
// rules moves `rulesRevision`, and the event tells the worker to match again.
import {
  type AppError,
  appError,
  type FieldIssue,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import type { MediaReferenceCounter } from '../../media/index.ts';
import {
  type CollectionKind,
  type CollectionRule,
  type CollectionSortOrder,
  collectionIssues,
  defaultSortOrder,
  type RulesMatch,
} from '../domain/collection-rules.ts';
import { handleFromTitle, nextFreeHandle } from '../domain/handles.ts';
import type {
  CollectionDependencies,
  CollectionListQuery,
  CollectionProductRecord,
  CollectionRecord,
  CollectionState,
} from './collection-ports.ts';
import { matchingProducts } from './collection-membership.ts';
import type { CatalogImage } from './ports.ts';

const COLLECTION_NOT_FOUND = notFoundError('Collection');

/** How often a generated handle is tried again when another collection took it meanwhile. */
const HANDLE_ATTEMPTS = 5;

/** A collection with its image; `null` once the image was deleted. */
export interface CollectionView extends CollectionRecord {
  readonly image: CatalogImage | null;
}

type CollectionChange =
  | { readonly kind: 'changed'; readonly collection: CollectionView }
  | { readonly kind: 'conflict'; readonly current: CollectionView };

type CollectionDeletion =
  { readonly kind: 'deleted' } | { readonly kind: 'conflict'; readonly current: CollectionView };

/** The fields a merchant sets; omitted ones keep their values (or defaults, when creating). */
interface CollectionChanges {
  readonly title?: string;
  readonly handle?: string;
  readonly descriptionHtml?: string;
  readonly rules?: readonly CollectionRule[];
  readonly rulesMatch?: RulesMatch;
  readonly sortOrder?: CollectionSortOrder;
  readonly imageMediaId?: Uuid | null;
  readonly seoTitle?: string | null;
  readonly seoDescription?: string | null;
  readonly templateSuffix?: string | null;
  readonly published?: boolean;
}

function handleTaken(): AppError {
  return appError('conflict', 'Another collection has this handle.', {
    issues: [{ path: 'handle', code: 'taken', message: 'Another collection has this handle.' }],
  });
}

function emptyAsNull(text: string | null | undefined): string | null {
  return text === undefined || text === null || text === '' ? null : text;
}

function sameRules(a: readonly CollectionRule[], b: readonly CollectionRule[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

abstract class CollectionUseCase {
  protected readonly deps: CollectionDependencies;

  constructor(deps: CollectionDependencies) {
    this.deps = deps;
  }

  protected async view(record: CollectionRecord): Promise<CollectionView> {
    if (record.imageMediaId === null) return { ...record, image: null };
    const images = await this.deps.media.images([record.imageMediaId]);
    return { ...record, image: images.get(record.imageMediaId) ?? null };
  }

  protected async found(id: Uuid): Promise<Result<CollectionView, AppError>> {
    const record = await this.deps.collections().find(id);
    return record === null
      ? { ok: false, error: COLLECTION_NOT_FOUND }
      : ok(await this.view(record));
  }

  /** A ready image of the library, locked against deletion until the unit ends. */
  protected async imageIssues(imageMediaId: Uuid | null): Promise<FieldIssue[]> {
    if (imageMediaId === null) return [];
    const usable = await this.deps.media.usableImages([imageMediaId]);
    return usable.has(imageMediaId)
      ? []
      : [{ path: 'imageId', code: 'invalid', message: 'Not a ready image of the media library.' }];
  }

  protected async conflict(id: Uuid): Promise<Result<CollectionChange, AppError>> {
    const latest = await this.deps.collections().find(id);
    return latest === null
      ? { ok: false, error: COLLECTION_NOT_FOUND }
      : ok({ kind: 'conflict', current: await this.view(latest) });
  }
}

class CreateCollection extends CollectionUseCase {
  /** Behind `collections:write`. A manual collection starts empty; the worker fills an automated one. */
  async execute(
    changes: CollectionChanges & { readonly title: string; readonly kind: CollectionKind },
  ): Promise<Result<CollectionView, AppError>> {
    const now = this.deps.clock.now();
    const rules = changes.rules ?? [];
    const sortOrder = changes.sortOrder ?? defaultSortOrder(changes.kind);
    const imageMediaId = changes.imageMediaId ?? null;
    const issues = [
      ...collectionIssues({ kind: changes.kind, rules, sortOrder }),
      ...(await this.imageIssues(imageMediaId)),
    ];
    if (issues.length > 0) return { ok: false, error: validationError(issues) };
    const state: Omit<CollectionState, 'handle'> = {
      title: changes.title,
      descriptionHtml: this.deps.richText.sanitize(changes.descriptionHtml ?? ''),
      kind: changes.kind,
      rules,
      rulesMatch: changes.rulesMatch ?? 'all',
      sortOrder,
      imageMediaId,
      seoTitle: emptyAsNull(changes.seoTitle),
      seoDescription: emptyAsNull(changes.seoDescription),
      templateSuffix: changes.templateSuffix ?? null,
      publishedAt: changes.published === true ? now : null,
      // An automated collection is born unmatched: the worker matches revision 1.
      rulesRevision: changes.kind === 'automated' ? 1 : 0,
    };
    const repository = this.deps.collections();
    const id = this.deps.ids.next();
    for (let attempt = 0; attempt < HANDLE_ATTEMPTS; attempt += 1) {
      let handle: string;
      if (changes.handle === undefined) {
        const base = handleFromTitle(changes.title);
        handle = nextFreeHandle(base, await repository.handlesLike(base));
      } else {
        if (await repository.handleTaken(changes.handle, null)) {
          return { ok: false, error: handleTaken() };
        }
        handle = changes.handle;
      }
      if ((await repository.insert(id, { ...state, handle }, now)) === 'saved') {
        await this.deps.events.record('created', { id, handle, kind: state.kind }, now);
        return this.found(id);
      }
      if (changes.handle !== undefined) break;
    }
    return { ok: false, error: handleTaken() };
  }
}

class GetCollection extends CollectionUseCase {
  execute(id: Uuid): Promise<Result<CollectionView, AppError>> {
    return this.found(id);
  }
}

class ListCollections extends CollectionUseCase {
  async execute(query: CollectionListQuery): Promise<readonly CollectionView[]> {
    const records = await this.deps.collections().list(query);
    const wanted = records.flatMap(({ imageMediaId }) =>
      imageMediaId === null ? [] : [imageMediaId],
    );
    const images = await this.deps.media.images(wanted);
    return records.map((record) => ({
      ...record,
      image: record.imageMediaId === null ? null : (images.get(record.imageMediaId) ?? null),
    }));
  }
}

class UpdateCollection extends CollectionUseCase {
  /** Behind `collections:write`, at the version the caller read (API design §6.2). */
  async execute(
    id: Uuid,
    expectedVersion: number,
    changes: CollectionChanges,
  ): Promise<Result<CollectionChange, AppError>> {
    const repository = this.deps.collections();
    const current = await repository.find(id);
    if (current === null) return { ok: false, error: COLLECTION_NOT_FOUND };
    if (current.version !== expectedVersion) {
      return ok({ kind: 'conflict', current: await this.view(current) });
    }
    const now = this.deps.clock.now();
    const rules = changes.rules ?? current.rules;
    const rulesMatch = changes.rulesMatch ?? current.rulesMatch;
    const sortOrder = changes.sortOrder ?? current.sortOrder;
    const imageMediaId =
      changes.imageMediaId === undefined ? current.imageMediaId : changes.imageMediaId;
    const issues = [
      ...collectionIssues({ kind: current.kind, rules, sortOrder }),
      ...(imageMediaId === current.imageMediaId ? [] : await this.imageIssues(imageMediaId)),
    ];
    if (issues.length > 0) return { ok: false, error: validationError(issues) };
    const handle = changes.handle ?? current.handle;
    if (
      handle.toLowerCase() !== current.handle.toLowerCase() &&
      (await repository.handleTaken(handle, id))
    ) {
      return { ok: false, error: handleTaken() };
    }
    const rulesChanged = !sameRules(rules, current.rules) || rulesMatch !== current.rulesMatch;
    let { publishedAt } = current;
    if (changes.published === false) publishedAt = null;
    if (changes.published === true && publishedAt === null) publishedAt = now;
    const state: CollectionState = {
      title: changes.title ?? current.title,
      handle,
      descriptionHtml:
        changes.descriptionHtml === undefined
          ? current.descriptionHtml
          : this.deps.richText.sanitize(changes.descriptionHtml),
      kind: current.kind,
      rules,
      rulesMatch,
      sortOrder,
      imageMediaId,
      seoTitle: changes.seoTitle === undefined ? current.seoTitle : emptyAsNull(changes.seoTitle),
      seoDescription:
        changes.seoDescription === undefined
          ? current.seoDescription
          : emptyAsNull(changes.seoDescription),
      templateSuffix:
        changes.templateSuffix === undefined ? current.templateSuffix : changes.templateSuffix,
      publishedAt,
      rulesRevision: current.rulesRevision + (rulesChanged ? 1 : 0),
    };
    const outcome = await repository.save(id, expectedVersion, state, now);
    if (outcome === 'handle_taken') return { ok: false, error: handleTaken() };
    if (outcome === 'version_conflict') return this.conflict(id);
    await this.deps.events.record('updated', { id, handle, kind: current.kind }, now);
    if (current.publishedAt !== null && handle !== current.handle) {
      // The old address leads to the new one (CNT-004).
      await this.deps.moved([
        { from: `/collections/${current.handle}`, to: `/collections/${handle}` },
      ]);
    }
    const collection = await this.found(id);
    return collection.ok ? ok({ kind: 'changed', collection: collection.value }) : collection;
  }
}

class DeleteCollection extends CollectionUseCase {
  /** Behind `collections:delete`. Its products stay in the catalog. */
  async execute(id: Uuid, expectedVersion: number): Promise<Result<CollectionDeletion, AppError>> {
    const repository = this.deps.collections();
    const current = await repository.find(id);
    if (current === null) return { ok: false, error: COLLECTION_NOT_FOUND };
    if (current.version === expectedVersion && (await repository.delete(id, expectedVersion))) {
      await this.deps.events.record('deleted', current, this.deps.clock.now());
      return ok({ kind: 'deleted' });
    }
    const latest = current.version === expectedVersion ? await repository.find(id) : current;
    return latest === null
      ? { ok: false, error: COLLECTION_NOT_FOUND }
      : ok({ kind: 'conflict', current: await this.view(latest) });
  }
}

class SetCollectionProducts extends CollectionUseCase {
  /**
   * Behind `collections:write` (CAT-004): the products of a manual collection, in the merchant's
   * order; adding, removing and reordering are one change of its version.
   */
  async execute(
    id: Uuid,
    expectedVersion: number,
    productIds: readonly Uuid[],
  ): Promise<Result<CollectionChange, AppError>> {
    const repository = this.deps.collections();
    const current = await repository.find(id);
    if (current === null) return { ok: false, error: COLLECTION_NOT_FOUND };
    if (current.kind === 'automated') {
      return {
        ok: false,
        error: appError('conflict', 'The products of an automated collection follow its rules.'),
      };
    }
    if (current.version !== expectedVersion) {
      return ok({ kind: 'conflict', current: await this.view(current) });
    }
    const live = await repository.liveProducts(productIds);
    const seen = new Set<Uuid>();
    const issues: FieldIssue[] = [];
    productIds.forEach((productId, index) => {
      const path = `productIds[${String(index)}]`;
      if (seen.has(productId)) {
        issues.push({ path, code: 'duplicate', message: 'This product is listed already.' });
      } else if (!live.has(productId)) {
        issues.push({ path, code: 'not_found', message: 'Not a product of this store.' });
      }
      seen.add(productId);
    });
    if (issues.length > 0) return { ok: false, error: validationError(issues) };
    const now = this.deps.clock.now();
    if (!(await repository.setProducts(id, expectedVersion, productIds, now))) {
      return this.conflict(id);
    }
    await this.deps.events.record('updated', current, now);
    const collection = await this.found(id);
    return collection.ok ? ok({ kind: 'changed', collection: collection.value }) : collection;
  }
}

class ListCollectionProducts extends CollectionUseCase {
  /** Behind `collections:read`: its products in its sort order, which the cursor belongs to. */
  async execute(
    id: Uuid,
    after: { readonly value: number | string; readonly id: Uuid } | null,
    limit: number,
  ): Promise<
    Result<
      {
        readonly sortOrder: CollectionSortOrder;
        readonly products: readonly CollectionProductRecord[];
      },
      AppError
    >
  > {
    const repository = this.deps.collections();
    const collection = await repository.find(id);
    if (collection === null) return { ok: false, error: COLLECTION_NOT_FOUND };
    const products = await repository.products({
      collectionId: id,
      sortOrder: collection.sortOrder,
      after,
      limit,
    });
    return ok({ sortOrder: collection.sortOrder, products });
  }
}

class PreviewCollectionRules extends CollectionUseCase {
  /**
   * Behind `collections:read`: how many products the rules match now, for the rule builder's live
   * count (P2.6.3). It saves nothing; the worker matches a saved collection the same way.
   */
  async execute(
    rules: readonly CollectionRule[],
    rulesMatch: RulesMatch,
  ): Promise<{ readonly count: number }> {
    return { count: (await matchingProducts(this.deps, rules, rulesMatch)).size };
  }
}

/**
 * Where collections show media (MED-003), registered with the media library: deleting an image a
 * collection shows asks for confirmation, then takes it off, each recording `collection.updated`.
 */
class CollectionMediaReferences implements MediaReferenceCounter {
  readonly #deps: CollectionDependencies;

  constructor(deps: CollectionDependencies) {
    this.#deps = deps;
  }

  usesOf(mediaId: Uuid): Promise<number> {
    return this.#deps.collections().imageUses(mediaId);
  }

  async release(mediaId: Uuid): Promise<void> {
    const now = this.#deps.clock.now();
    const released = await this.#deps.collections().releaseImage(mediaId, now);
    for (const collection of released) await this.#deps.events.record('updated', collection, now);
  }
}

export interface CollectionUseCases {
  readonly createCollection: CreateCollection;
  readonly getCollection: GetCollection;
  readonly listCollections: ListCollections;
  readonly updateCollection: UpdateCollection;
  readonly deleteCollection: DeleteCollection;
  readonly setCollectionProducts: SetCollectionProducts;
  readonly listCollectionProducts: ListCollectionProducts;
  readonly previewCollectionRules: PreviewCollectionRules;
  readonly mediaReferences: CollectionMediaReferences;
}

export function createCollectionUseCases(deps: CollectionDependencies): CollectionUseCases {
  return {
    createCollection: new CreateCollection(deps),
    getCollection: new GetCollection(deps),
    listCollections: new ListCollections(deps),
    updateCollection: new UpdateCollection(deps),
    deleteCollection: new DeleteCollection(deps),
    setCollectionProducts: new SetCollectionProducts(deps),
    listCollectionProducts: new ListCollectionProducts(deps),
    previewCollectionRules: new PreviewCollectionRules(deps),
    mediaReferences: new CollectionMediaReferences(deps),
  };
}
