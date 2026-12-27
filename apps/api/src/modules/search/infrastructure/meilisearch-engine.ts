// The `SearchEngine` port on Meilisearch (ADR-010; P2.5.1), through meilisearch-js. Every write is
// a task the engine applies later: the adapter waits for it, and throws when it failed, so that a
// caller only forgets a change once the index holds it. Every read of documents is filtered by the
// store first (`productFilter`).
import type { Uuid } from '@sb/core';
import { Meilisearch, MeilisearchApiError, type Task } from 'meilisearch';

import { type IndexSettings, settingsDiffer } from '../domain/index-settings.ts';
import type { ProductDocument } from '../domain/product-document.ts';
import { productFilter, type ProductSearchFilter } from '../domain/search-filter.ts';
import type {
  FacetCounts,
  FacetRequest,
  ProductSearchQuery,
  ProductSearchResult,
  SearchEngine,
} from '../application/ports.ts';

/** How long a write may wait for the engine to apply it. */
const TASK_TIMEOUT_MS = 60_000;
const TASK_INTERVAL_MS = 25;
/** Indexes listed per request. */
const INDEX_PAGE = 100;

class SearchTaskError extends Error {
  constructor(task: Task) {
    super(
      `Meilisearch task ${String(task.uid)} (${task.type}) ${task.status}: ${
        task.error?.message ?? 'no error given'
      }`,
    );
    this.name = 'SearchTaskError';
  }
}

function codeOf(error: unknown): string | undefined {
  return error instanceof MeilisearchApiError ? error.cause?.code : undefined;
}

export class MeilisearchEngine implements SearchEngine {
  readonly #client: Meilisearch;

  constructor(options: {
    readonly url: string;
    readonly apiKey: string;
    /** How long a request may take, where someone waits for the answer; no limit by default. */
    readonly timeoutMs?: number;
  }) {
    this.#client = new Meilisearch({
      host: options.url,
      apiKey: options.apiKey,
      ...(options.timeoutMs === undefined ? {} : { timeout: options.timeoutMs }),
    });
  }

  async #applied(
    enqueued: { waitTask: (options: { timeout: number; interval: number }) => Promise<Task> },
    tolerated: readonly string[] = [],
  ): Promise<void> {
    const task = await enqueued.waitTask({ timeout: TASK_TIMEOUT_MS, interval: TASK_INTERVAL_MS });
    if (task.status === 'succeeded') return;
    if (task.status === 'failed' && tolerated.includes(task.error?.code ?? '')) return;
    throw new SearchTaskError(task);
  }

  async ensureIndex(index: string, settings: IndexSettings): Promise<void> {
    try {
      await this.#client.index(index).getRawInfo();
    } catch (error) {
      if (codeOf(error) !== 'index_not_found') throw error;
      // Another worker may create it meanwhile: that is as good.
      await this.#applied(this.#client.createIndex(index, { primaryKey: 'id' }), [
        'index_already_exists',
      ]);
    }
    const current = await this.#client.index(index).getSettings();
    if (!settingsDiffer(current, settings)) return;
    await this.#applied(
      this.#client.index(index).updateSettings({
        rankingRules: [...settings.rankingRules],
        searchableAttributes: [...settings.searchableAttributes],
        filterableAttributes: [...settings.filterableAttributes],
        sortableAttributes: [...settings.sortableAttributes],
        faceting: {
          maxValuesPerFacet: settings.faceting.maxValuesPerFacet,
          sortFacetValuesBy: { ...settings.faceting.sortFacetValuesBy },
        },
      }),
    );
  }

  async upsert(index: string, documents: readonly ProductDocument[]): Promise<void> {
    if (documents.length === 0) return;
    await this.#applied(
      this.#client.index<ProductDocument>(index).addDocuments([...documents], { primaryKey: 'id' }),
    );
  }

  async remove(index: string, ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.#applied(this.#client.index(index).deleteDocuments([...ids]));
  }

  /** Every document of a store whose data is deleted; an index that is not there has none. */
  async removeStore(index: string, storeId: Uuid): Promise<void> {
    if (!(await this.indexNames(index)).includes(index)) return;
    await this.#applied(
      this.#client.index(index).deleteDocuments({ filter: productFilter(storeId, {}) }),
    );
  }

  async documentIds(
    index: string,
    storeId: Uuid,
    filter: ProductSearchFilter,
    page: {
      readonly offset: number;
      readonly limit: number;
      readonly sort?: readonly string[];
    },
  ): Promise<readonly string[]> {
    const { results } = await this.#client
      .index<{ id: string }>(index)
      .getDocuments<{ id: string }>({
        filter: productFilter(storeId, filter),
        fields: ['id'],
        offset: page.offset,
        limit: page.limit,
        ...(page.sort === undefined ? {} : { sort: [...page.sort] }),
      });
    return results.map(({ id }) => id);
  }

  async facets(
    index: string,
    storeId: Uuid,
    requests: readonly FacetRequest[],
  ): Promise<readonly FacetCounts[]> {
    const { results } = await this.#client.multiSearch({
      queries: requests.map(({ q, filter, facets }) => ({
        indexUid: index,
        q: q ?? '',
        filter: productFilter(storeId, filter),
        facets: [...facets],
        limit: 0,
      })),
    });
    return results.map(({ facetDistribution, facetStats }) => ({
      counts: facetDistribution ?? {},
      ranges: facetStats ?? {},
    }));
  }

  async count(index: string, storeId: Uuid): Promise<number> {
    // The documents route counts exactly; a search's total stops at the pagination limit.
    const { total } = await this.#client.index(index).getDocuments({
      filter: productFilter(storeId, {}),
      fields: ['id'],
      limit: 1,
    });
    return total;
  }

  async search(
    index: string,
    storeId: Uuid,
    query: ProductSearchQuery,
  ): Promise<ProductSearchResult> {
    const response = await this.#client.index<ProductDocument>(index).search(query.q, {
      filter: productFilter(storeId, query.filter),
      offset: query.offset,
      limit: query.limit,
      ...(query.sort === undefined ? {} : { sort: [...query.sort] }),
    });
    return { hits: response.hits, total: response.estimatedTotalHits };
  }

  async searchIds(
    index: string,
    storeId: Uuid,
    query: ProductSearchQuery,
  ): Promise<{ readonly ids: readonly string[]; readonly total: number }> {
    const response = await this.#client.index<{ id: string }>(index).search(query.q, {
      filter: productFilter(storeId, query.filter),
      attributesToRetrieve: ['id'],
      offset: query.offset,
      limit: query.limit,
      ...(query.sort === undefined ? {} : { sort: [...query.sort] }),
    });
    return { ids: response.hits.map(({ id }) => id), total: response.estimatedTotalHits };
  }

  async indexNames(prefix: string): Promise<readonly string[]> {
    const names: string[] = [];
    for (let offset = 0; ; offset += INDEX_PAGE) {
      const { results } = await this.#client.getRawIndexes({ offset, limit: INDEX_PAGE });
      names.push(...results.map(({ uid }) => uid).filter((uid) => uid.startsWith(prefix)));
      if (results.length < INDEX_PAGE) return names;
    }
  }

  async swap(a: string, b: string): Promise<void> {
    await this.#applied(this.#client.swapIndexes([{ indexes: [a, b], rename: false }]));
  }

  async drop(index: string): Promise<void> {
    await this.#applied(this.#client.deleteIndex(index), ['index_not_found']);
  }
}
