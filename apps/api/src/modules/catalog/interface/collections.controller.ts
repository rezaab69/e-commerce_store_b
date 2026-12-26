// Collections in the Admin API (API design §10.2; CAT-004, CAT-005). The tenant interceptor admits
// the caller to the store, checks `collections:read`, `collections:write` or `collections:delete`
// and opens the store's unit of work (P1.3.1, P1.4.2); `If-Match` arrives as `expectedVersion`
// (API design §6.2). A manual collection's products change with the collection's version.
import { Controller, Inject } from '@nestjs/common';
import {
  createCollection,
  deleteCollection,
  getCollection,
  listCollectionProducts,
  listCollections,
  previewCollectionRules,
  type RouteInput,
  type RouteReplyBody,
  setCollectionProducts,
  updateCollection,
  type UpdateCollectionRequest,
} from '@sb/contracts';
import { decodeTypeId, encodeTypeId, ID_PREFIXES, notFoundError, type Uuid } from '@sb/core';
import { z } from 'zod';

import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { versionConflict } from '../../../runtime/http/concurrency.ts';
import { ContractInput, Endpoint } from '../../../runtime/http/endpoint.ts';
import { decodeCursor, pageOf } from '../../../runtime/http/pagination.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import type { CollectionUseCases, CollectionView } from '../application/collections.ts';
import { COLLECTION_USE_CASES } from '../catalog.tokens.ts';

type CollectionBody = RouteReplyBody<typeof getCollection, 200>;
type CollectionProductBody = RouteReplyBody<typeof listCollectionProducts, 200>['data'][number];

const LIST_POSITIONS = {
  updatedAt: z.tuple([z.iso.datetime(), z.uuid()]),
  createdAt: z.tuple([z.iso.datetime(), z.uuid()]),
  title: z.tuple([z.string(), z.uuid()]),
};

/** A position in a collection's products: the sort value (text or a number), then the product. */
const PRODUCT_POSITION = z.tuple([z.union([z.string(), z.number()]), z.uuid()]);

const ENTITY_NAMES = { collection: 'Collection', product: 'Product', media: 'Media' } as const;

/** The UUID of a TypeID the contract has checked; one of another kind is not found. */
function uuidOf(entity: keyof typeof ENTITY_NAMES, id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES[entity], id);
  if (!decoded.ok) throw new AppErrorException(notFoundError(ENTITY_NAMES[entity]));
  return decoded.value;
}

function collectionBody(collection: CollectionView): CollectionBody {
  const { image } = collection;
  return {
    id: encodeTypeId(ID_PREFIXES.collection, collection.id),
    title: collection.title,
    handle: collection.handle,
    descriptionHtml: collection.descriptionHtml,
    kind: collection.kind,
    rules: collection.rules.map((rule) => ({ ...rule })),
    rulesMatch: collection.rulesMatch,
    sortOrder: collection.sortOrder,
    image:
      image === null
        ? null
        : {
            id: encodeTypeId(ID_PREFIXES.media, image.id),
            alt: image.alt,
            width: image.width,
            height: image.height,
            image:
              image.image === null
                ? null
                : {
                    thumbnailUrl: image.image.thumbnailUrl,
                    sizes: image.image.sizes.map((size) => ({ ...size })),
                  },
          },
    seo: { title: collection.seoTitle, description: collection.seoDescription },
    templateSuffix: collection.templateSuffix,
    published: collection.publishedAt !== null,
    publishedAt: collection.publishedAt?.toISOString() ?? null,
    productsCount: collection.productsCount,
    membershipPending:
      collection.kind === 'automated' && collection.membershipRevision < collection.rulesRevision,
    createdAt: collection.createdAt.toISOString(),
    updatedAt: collection.updatedAt.toISOString(),
    version: collection.version,
  };
}

/** The request's fields as use-case changes; omitted fields stay out. */
function collectionChanges(body: z.output<typeof UpdateCollectionRequest>) {
  return {
    ...(body.title === undefined ? {} : { title: body.title }),
    ...(body.handle === undefined ? {} : { handle: body.handle }),
    ...(body.descriptionHtml === undefined ? {} : { descriptionHtml: body.descriptionHtml }),
    ...(body.rules === undefined ? {} : { rules: body.rules }),
    ...(body.rulesMatch === undefined ? {} : { rulesMatch: body.rulesMatch }),
    ...(body.sortOrder === undefined ? {} : { sortOrder: body.sortOrder }),
    ...(body.imageId === undefined
      ? {}
      : { imageMediaId: body.imageId === null ? null : uuidOf('media', body.imageId) }),
    ...(body.seo?.title === undefined ? {} : { seoTitle: body.seo.title }),
    ...(body.seo?.description === undefined ? {} : { seoDescription: body.seo.description }),
    ...(body.templateSuffix === undefined ? {} : { templateSuffix: body.templateSuffix }),
    ...(body.published === undefined ? {} : { published: body.published }),
  };
}

@Controller()
export class CollectionsController {
  readonly #useCases: CollectionUseCases;

  constructor(@Inject(COLLECTION_USE_CASES) useCases: CollectionUseCases) {
    this.#useCases = useCases;
  }

  @Endpoint(listCollections)
  async listCollections(
    @ContractInput() { query }: RouteInput<typeof listCollections>,
  ): Promise<RouteReplyBody<typeof listCollections, 200>> {
    const { field, direction } = query.sort;
    const sortKey = `${field}:${direction}`;
    const after = orProblem(decodeCursor(query.cursor, sortKey, LIST_POSITIONS[field]));
    const collections = await this.#useCases.listCollections.execute({
      // One more than the page: it tells whether there is a next one.
      limit: query.limit + 1,
      sort: query.sort,
      after:
        after === null
          ? null
          : {
              value: field === 'title' ? after[0] : new Date(after[0]),
              // Verified boundary: the cursor's schema checked that the identifier is a UUID.
              id: after[1] as Uuid,
            },
      search: query.q ?? null,
      kind: query.kind ?? null,
      ids: query.ids?.map((id) => uuidOf('collection', id)),
    });
    const listed = pageOf(collections, query.limit, sortKey, (item) => [
      field === 'title' ? item.title : item[field].toISOString(),
      item.id,
    ]);
    return { data: listed.data.map(collectionBody), page: listed.page };
  }

  @Endpoint(createCollection)
  async createCollection(
    @ContractInput() { body }: RouteInput<typeof createCollection>,
  ): Promise<CollectionBody> {
    const collection = orProblem(
      await this.#useCases.createCollection.execute({
        ...collectionChanges(body),
        title: body.title,
        kind: body.kind,
        rulesMatch: body.rulesMatch,
        published: body.published,
      }),
    );
    noteAudit({ title: collection.title, handle: collection.handle, kind: collection.kind });
    return collectionBody(collection);
  }

  @Endpoint(getCollection)
  async getCollection(
    @ContractInput() { params }: RouteInput<typeof getCollection>,
  ): Promise<CollectionBody> {
    return collectionBody(
      orProblem(
        await this.#useCases.getCollection.execute(uuidOf('collection', params.collectionId)),
      ),
    );
  }

  @Endpoint(updateCollection)
  async updateCollection(
    @ContractInput() { params, body, expectedVersion }: RouteInput<typeof updateCollection>,
  ): Promise<CollectionBody> {
    const outcome = orProblem(
      await this.#useCases.updateCollection.execute(
        uuidOf('collection', params.collectionId),
        expectedVersion,
        collectionChanges(body),
      ),
    );
    if (outcome.kind === 'conflict') versionConflict(collectionBody(outcome.current));
    noteAudit({ fields: Object.keys(body).sort().join(',') });
    return collectionBody(outcome.collection);
  }

  @Endpoint(deleteCollection)
  async deleteCollection(
    @ContractInput() { params, expectedVersion }: RouteInput<typeof deleteCollection>,
  ): Promise<void> {
    const outcome = orProblem(
      await this.#useCases.deleteCollection.execute(
        uuidOf('collection', params.collectionId),
        expectedVersion,
      ),
    );
    if (outcome.kind === 'conflict') versionConflict(collectionBody(outcome.current));
  }

  @Endpoint(previewCollectionRules)
  async previewCollectionRules(
    @ContractInput() { query }: RouteInput<typeof previewCollectionRules>,
  ): Promise<RouteReplyBody<typeof previewCollectionRules, 200>> {
    return this.#useCases.previewCollectionRules.execute(query.rules, query.rulesMatch);
  }

  @Endpoint(listCollectionProducts)
  async listCollectionProducts(
    @ContractInput() { params, query }: RouteInput<typeof listCollectionProducts>,
  ): Promise<RouteReplyBody<typeof listCollectionProducts, 200>> {
    const id = uuidOf('collection', params.collectionId);
    // The cursor belongs to the collection and its sort order when the first page was read.
    const sortKey = (sortOrder: string): string => `${params.collectionId}:${sortOrder}`;
    const current = orProblem(await this.#useCases.getCollection.execute(id));
    const after = orProblem(
      decodeCursor(query.cursor, sortKey(current.sortOrder), PRODUCT_POSITION),
    );
    const { sortOrder, products } = orProblem(
      await this.#useCases.listCollectionProducts.execute(
        id,
        // Verified boundary: the cursor's schema checked that the identifier is a UUID.
        after === null ? null : { value: after[0], id: after[1] as Uuid },
        query.limit + 1,
      ),
    );
    const listed = pageOf(products, query.limit, sortKey(sortOrder), (item) => [
      item.sortValue,
      item.id,
    ]);
    return {
      data: listed.data.map((product): CollectionProductBody => ({
        id: encodeTypeId(ID_PREFIXES.product, product.id),
        title: product.title,
        handle: product.handle,
        status: product.status,
        position: product.position,
      })),
      page: listed.page,
    };
  }

  @Endpoint(setCollectionProducts)
  async setCollectionProducts(
    @ContractInput() { params, body, expectedVersion }: RouteInput<typeof setCollectionProducts>,
  ): Promise<CollectionBody> {
    const outcome = orProblem(
      await this.#useCases.setCollectionProducts.execute(
        uuidOf('collection', params.collectionId),
        expectedVersion,
        body.productIds.map((productId) => uuidOf('product', productId)),
      ),
    );
    if (outcome.kind === 'conflict') versionConflict(collectionBody(outcome.current));
    noteAudit({ products: body.productIds.length });
    return collectionBody(outcome.collection);
  }
}
