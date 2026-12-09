// The public interface of the catalog module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export { CatalogModule } from './catalog.module.ts';
export { VariantListenerRegistry } from './application/variant-listeners.ts';
export { CatalogVariants } from './infrastructure/catalog-variants.ts';
