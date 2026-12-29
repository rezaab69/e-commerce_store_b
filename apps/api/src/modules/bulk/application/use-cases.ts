import { CleanUpBulkJobs } from './cleanup.ts';
import { CustomerImportRunner } from './customer-import.ts';
import {
  auditExportRunner,
  customerExportRunner,
  inventoryExportRunner,
  orderExportRunner,
  productExportRunner,
} from './exports.ts';
import { InventoryImportRunner } from './inventory-import.ts';
import { type BulkJobUseCases, createBulkJobUseCases } from './jobs.ts';
import type { BulkDependencies } from './ports.ts';
import { ProductEditRunner } from './product-edit.ts';
import { ProductImportRunner } from './product-import.ts';
import { RunBulkJob } from './run.ts';
import { StoreExportRunner } from './store-archive.ts';

export interface BulkUseCases extends BulkJobUseCases {
  readonly runBulkJob: RunBulkJob;
  readonly cleanUpBulkJobs: CleanUpBulkJobs;
}

export function createBulkUseCases(
  deps: BulkDependencies,
  options: { readonly maxRows?: number } = {},
): BulkUseCases {
  return {
    ...createBulkJobUseCases(deps),
    runBulkJob: new RunBulkJob(deps, {
      product_import: new ProductImportRunner(options),
      product_export: productExportRunner,
      inventory_import: new InventoryImportRunner(options),
      inventory_export: inventoryExportRunner,
      customer_import: new CustomerImportRunner(options),
      customer_export: customerExportRunner,
      order_export: orderExportRunner,
      audit_export: auditExportRunner,
      store_export: new StoreExportRunner(),
      product_edit: new ProductEditRunner(),
    }),
    cleanUpBulkJobs: new CleanUpBulkJobs(deps),
  };
}
