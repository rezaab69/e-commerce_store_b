// The public interface of the search module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export { SearchModule, SearchWorkerModule } from './search.module.ts';
export {
  type CollectionFacets,
  type CollectionFilter,
  type FilteredOrder,
  ProductFiltering,
} from './application/product-filtering.ts';
export { ProductIndexSubscriber } from './interface/product-index.subscriber.ts';
export {
  SearchCheckProcessor,
  SearchConsistencyScheduleProcessor,
  SearchReindexAllProcessor,
  SearchReindexBuildProcessor,
  SearchReindexStoreProcessor,
  SearchSyncProcessor,
} from './interface/search-jobs.processor.ts';
