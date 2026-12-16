# The search module

What this module owns is its row in the [module map of system architecture §6.1](../../../../../docs/architecture/01-system-architecture.md#61-module-map): the product search index, kept in step with the catalog, the stock and the media library (system architecture §11, from P2-WP5), and the storefront's search, filters and facets over it (P3-WP3, P3-WP7).

| Folder            | Holds                                                             | Must not                                          |
| ----------------- | ----------------------------------------------------------------- | ------------------------------------------------- |
| `domain/`         | Entities, value objects, domain services, events, invariants      | Import frameworks, the ORM, or anything doing I/O |
| `application/`    | One use case per command or query; the ports the module needs     | Know about HTTP or SQL                            |
| `infrastructure/` | Repositories and provider adapters                                | Contain business rules                            |
| `interface/`      | Controllers bound to contracts, job processors, event subscribers | Contain business rules                            |

Other modules import only `index.ts`. These rules are engineering standards §4, and `pnpm lint` checks them.

## How it works

| Concern | Where | Rule |
| --- | --- | --- |
| Document | `domain/product-document.ts` | One per live product, keyed by its UUID: titles, options and their values (`option_values`, searched), each value with its option as `Name:Value` (`option_pairs`, filtered and counted; P3-WP7), lowest and highest live variant price (minor units), whether any variant can be bought (inventory's `InventoryAvailability`), collections (TypeIDs), the first image (`MediaAccess`), dates |
| Store filter | `domain/search-filter.ts`, `infrastructure/meilisearch-engine.ts` | Every read of documents names the store; `store_id = "…"` comes first, and every value is quoted and escaped. Callers pass typed criteria, never filter text |
| Index settings | `domain/index-settings.ts` | Code; applied by the worker when the engine's differ. Index `<SEARCH_INDEX_PREFIX>_products`. `sort` is the first ranking rule, so a sorted search is strictly in order. New settings or fields reach existing documents with `pnpm platform search reindex --all` |
| Following changes | `interface/product-index.subscriber.ts`, `infrastructure/postgres-index-queue.ts` | `search.index_products` queues each changed product or collection in `tenant.search_index_queue` in the event's transaction, and asks for a sync of the store after commit |
| Syncs | `application/indexing.ts`, `interface/search-jobs.processor.ts` | Make sure the index exists, read the oldest queued changes, build documents in short units of work, write between them, wait for the engine, then remove the rows at the revision read. A collection rewrites only products whose membership the index has wrong |
| Reindexes | same, `infrastructure/search-jobs.ts`, `system/search-reindex.ts` | A store in place, then pruned; every store into a new index, written to by syncs too while a Valkey flag names it, then swapped in. The flag is also the lock |
| Filtered collections and search | `application/product-filtering.ts` | For the Storefront API (P3-WP3, P3-WP7): the identifiers of a collection's active products that match, sorted, and the facets, each counted without its own filter, options included (one multi-search request); the identifiers that match words, by relevance or a sort, with the engine's estimated total (`searchIds`); and suggestions. Option facets are grouped by name case aside, named as most of their values write them. Reads give up after two seconds; the caller reads the products from the catalog |
| Consistency | `SearchCheckProcessor` | Hourly per store: queued changes → the sync is asked for again; counts differ with nothing queued → reindexed. Metrics `sb.search.consistency.checks`, `sb.search.consistency.drifted_documents` |
| Ordering | `runtime/queue/job.ts` (`QUEUE_GLOBAL_CONCURRENCY`) | The `search-index` queue runs one job at a time across every worker, so writes never overtake each other |

Tests: `domain/search-domain.test.ts` (the document, the filter's escaping with a fast-check property, the settings), `application/indexing.test.ts` (syncs, reindexes, the lock and the check on the in-memory test bed), `interface/*.test.ts` and `infrastructure/search-jobs.test.ts` (the subscriber, the job chains, the producers). `search.int.test.ts` runs it all against Meilisearch, PostgreSQL and Valkey: the Verify step, a cross-store search, both reindexes and the check.
