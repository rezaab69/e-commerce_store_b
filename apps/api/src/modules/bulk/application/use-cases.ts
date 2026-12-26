import { CleanUpBulkJobs } from './cleanup.ts';
import { CustomerImportRunner } from './customer-import.ts';
import {
  AuditExportRunner,
  CustomerExportRunner,
  InventoryExportRunner,
  OrderExportRunner,
  ProductExportRunner,
} from './exports.ts';
import { InventoryImportRunner } from './inventory-import.ts';
import { type BulkJobUseCases, createBulkJobUseCases } from './jobs.ts';
import type { BulkDependencies } from './ports.ts';
import { ProductImportRunner } from './product-import.ts';
import { RunBulkJob } from './run.ts';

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
      product_export: new ProductExportRunner(),
      inventory_import: new InventoryImportRunner(options),
      inventory_export: new InventoryExportRunner(),
      customer_import: new CustomerImportRunner(options),
      customer_export: new CustomerExportRunner(),
      order_export: new OrderExportRunner(),
      audit_export: new AuditExportRunner(),
    }),
    cleanUpBulkJobs: new CleanUpBulkJobs(deps),
  };
}
