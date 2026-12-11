// The catalog's products for the bulk module's imports and exports (P2-WP7), exported by
// `index.ts`. Each call runs in the caller's open unit of work.
import type { AppError, Result, Uuid } from '@sb/core';

import type { ProductListQuery } from './ports.ts';
import type {
  ExportedProduct,
  ExportFilters,
  ExportProducts,
  ImportOutcome,
  ImportProduct,
  ProductImport,
} from './product-transfer.ts';

export class CatalogTransfer {
  readonly #import: ImportProduct;
  readonly #export: ExportProducts;

  constructor(useCases: {
    readonly importProduct: ImportProduct;
    readonly exportProducts: ExportProducts;
  }) {
    this.#import = useCases.importProduct;
    this.#export = useCases.exportProducts;
  }

  /** Creates or updates the product with the handle; the caller checked `products:write`. */
  importProduct(storeId: Uuid, product: ProductImport): Promise<Result<ImportOutcome, AppError>> {
    return this.#import.execute(storeId, product);
  }

  /** The next products after `after`, oldest first; the caller checked `products:read`. */
  exportPage(
    filters: ExportFilters,
    after: ProductListQuery['after'],
    limit: number,
  ): Promise<readonly ExportedProduct[]> {
    return this.#export.page(filters, after, limit);
  }
}
