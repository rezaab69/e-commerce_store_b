// The public interface of the catalog module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export { CatalogModule, CatalogWorkerModule } from './catalog.module.ts';
export { CollectionStockRegistry } from './application/collection-stock.ts';
export { CollectionMembershipSubscriber } from './interface/collection-membership.subscriber.ts';
export { VariantListenerRegistry } from './application/variant-listeners.ts';
export { CatalogVariants } from './infrastructure/catalog-variants.ts';
export { CatalogProducts } from './infrastructure/catalog-products.ts';
export {
  type ShownCollection,
  type SitemapEntry,
  type ShownProduct,
  type ShownProductDetails,
  type ShownReference,
  StorefrontCatalog,
} from './infrastructure/storefront-catalog.ts';
export { StockedVariantsRegistry } from './infrastructure/stocked-variants.ts';
export { CatalogTransfer } from './application/catalog-transfer.ts';
export type {
  ExportedProduct,
  ExportFilters,
  ImportedVariant,
  ImportOutcome,
  ProductImport,
} from './application/product-transfer.ts';
export { PublishProductsProcessor } from './interface/publish-products.processor.ts';
export { PUBLISH_PRODUCTS_SCHEDULE } from './catalog.tokens.ts';
