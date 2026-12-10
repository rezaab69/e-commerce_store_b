// The products of automated collections (CAT-005), kept by the worker: the catalog's subscriber
// (`interface/collection-membership.subscriber.ts`) calls these on product, stock and collection
// events, each in a unit of work of the event's store. Matching one product locks the automated
// collections against a rebuild (`FOR SHARE`) and then the product (`FOR UPDATE`), so it reads the
// product as last committed and never interleaves with a rebuild; a rebuild locks its collection
// (`FOR UPDATE`) and matches every product. A collection whose products changed records
// `collection.updated`.
import type { Uuid } from '@sb/core';

import {
  type CollectionRule,
  matchesRules,
  type RuleSubject,
  type RulesMatch,
  rulesNeedStock,
} from '../domain/collection-rules.ts';
import type {
  CollectionDependencies,
  CollectionRef,
  MatchingCollection,
  ProductSubject,
} from './collection-ports.ts';

/** Products matched per step of a rebuild. */
const REBUILD_BATCH = 500;

/** What matching needs: no media, no sanitizer. */
type MembershipDependencies = Pick<
  CollectionDependencies,
  'clock' | 'collections' | 'events' | 'stock'
>;

export class CollectionMembership {
  readonly #deps: MembershipDependencies;

  constructor(deps: MembershipDependencies) {
    this.#deps = deps;
  }

  /** After `product.created` or `product.updated`: the product joins or leaves collections. */
  async productChanged(productId: Uuid): Promise<void> {
    const collections = await this.#deps.collections().matchingCollections();
    if (collections.length === 0) return;
    await this.#matchProduct(collections, productId);
  }

  /** After `inventory.level_changed`: only collections with stock rules can change. */
  async stockChanged(variantId: Uuid): Promise<void> {
    const collections = (await this.#deps.collections().matchingCollections()).filter(({ rules }) =>
      rulesNeedStock(rules),
    );
    if (collections.length === 0) return;
    const productId = await this.#deps.collections().productOfVariant(variantId);
    if (productId !== null) await this.#matchProduct(collections, productId);
  }

  /** After `product.deleted`: the product leaves every collection, manual ones too. */
  async productDeleted(productId: Uuid): Promise<void> {
    const left = await this.#deps.collections().removeProduct(productId);
    const now = this.#deps.clock.now();
    for (const collection of left) await this.#deps.events.record('updated', collection, now);
  }

  /**
   * An operator's full rebuild (`pnpm platform collections rebuild`): every automated collection
   * is marked stale and announced, and the worker rebuilds each from its event.
   */
  async requestRebuild(): Promise<readonly CollectionRef[]> {
    const stale = await this.#deps.collections().markAllStale();
    const now = this.#deps.clock.now();
    for (const collection of stale) await this.#deps.events.record('updated', collection, now);
    return stale;
  }

  /** After `collection.created` or `collection.updated`: rebuilds it if its rules moved on. */
  async collectionChanged(collectionId: Uuid): Promise<void> {
    const collection = await this.#deps.collections().lockForRebuild(collectionId);
    if (collection === null || collection.membershipRevision >= collection.rulesRevision) return;
    await this.#rebuild(collection);
  }

  async #matchProduct(collections: readonly MatchingCollection[], productId: Uuid): Promise<void> {
    const repository = this.#deps.collections();
    const subject = await repository.lockSubject(productId);
    if (subject === null) {
      await this.productDeleted(productId);
      return;
    }
    const needsStock = collections.some(({ rules }) => rulesNeedStock(rules));
    const [product] = await ruleSubjects(this.#deps, [subject], needsStock);
    if (product === undefined) return;
    const matched = await repository.matchedCollectionsOf(productId);
    const now = this.#deps.clock.now();
    for (const collection of collections) {
      const belongs = matchesRules(product, collection.rules, collection.rulesMatch);
      if (belongs === matched.has(collection.id)) continue;
      if (belongs) await repository.addMatches(collection.id, [productId], now);
      else await repository.removeMatches(collection.id, [productId]);
      await this.#deps.events.record('updated', collection, now);
    }
  }

  async #rebuild(collection: MatchingCollection): Promise<void> {
    const repository = this.#deps.collections();
    const matches = await matchingProducts(this.#deps, collection.rules, collection.rulesMatch);
    const current = await repository.matchedProducts(collection.id);
    const added = [...matches].filter((id) => !current.has(id));
    const removed = [...current].filter((id) => !matches.has(id));
    const now = this.#deps.clock.now();
    if (added.length > 0) await repository.addMatches(collection.id, added, now);
    if (removed.length > 0) await repository.removeMatches(collection.id, removed);
    await repository.markMatched(collection.id, collection.rulesRevision);
    if (added.length > 0 || removed.length > 0) {
      await this.#deps.events.record('updated', collection, now);
    }
  }
}

/**
 * The store's products, not deleted, that `rules` match now: every product is read in batches and
 * evaluated as the domain says. A rebuild and the rule builder's preview both match this way.
 */
export async function matchingProducts(
  deps: Pick<CollectionDependencies, 'collections' | 'stock'>,
  rules: readonly CollectionRule[],
  rulesMatch: RulesMatch,
): Promise<Set<Uuid>> {
  const matches = new Set<Uuid>();
  if (rules.length === 0) return matches;
  const repository = deps.collections();
  const needsStock = rulesNeedStock(rules);
  let after: Uuid | null = null;
  for (;;) {
    const batch = await repository.subjects(after, REBUILD_BATCH);
    const products = await ruleSubjects(deps, batch, needsStock);
    batch.forEach(({ id }, index) => {
      const product = products[index];
      if (product !== undefined && matchesRules(product, rules, rulesMatch)) matches.add(id);
    });
    const last = batch.at(-1);
    if (last === undefined || batch.length < REBUILD_BATCH) break;
    after = last.id;
  }
  return matches;
}

/** The products as rules read them, in order, with their tracked variants' stock if needed. */
async function ruleSubjects(
  deps: Pick<CollectionDependencies, 'stock'>,
  subjects: readonly ProductSubject[],
  needsStock: boolean,
): Promise<readonly RuleSubject[]> {
  const tracked = needsStock
    ? subjects.flatMap(({ variants }) => variants.filter((v) => v.tracked).map(({ id }) => id))
    : [];
  const stock =
    tracked.length === 0 ? new Map<Uuid, number>() : await deps.stock.availableOf(tracked);
  return subjects.map((subject) => ({
    title: subject.title,
    vendor: subject.vendor,
    productType: subject.productType,
    tags: subject.tags,
    variants: subject.variants.map((variant) => ({
      priceAmount: variant.priceAmount,
      available: variant.tracked ? (stock.get(variant.id) ?? 0) : null,
    })),
  }));
}
