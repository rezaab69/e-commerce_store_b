// Exports (CAT-008, INV-006; P2.7.4): the products the filters select, or the stock levels of one
// location or all, written as CSV to the job's result file a page at a time, so that no unit of
// work stays open while the file is written. An export that stopped starts again from the
// beginning: its file is written in one piece or not at all.
import {
  ORDER_FINANCIAL_STATUS_VALUES,
  ORDER_FULFILLMENT_STATUS_VALUES,
  ORDER_STATUS_VALUES,
} from '@sb/contracts';
import { decodeTypeId, type IdPrefix, ID_PREFIXES, type Uuid } from '@sb/core';

import type { ExportedProduct, ExportFilters } from '../../catalog/index.ts';
import type { CustomerExportFilter, ExportedCustomer } from '../../customers/index.ts';
import type { ExportedOrder, OrderExportFilter } from '../../orders/index.ts';
import type { AuditFilter, AuditView } from '../../audit/index.ts';
import { AUDIT_COLUMNS, auditRecord } from './formats/audit-csv.ts';
import { CUSTOMER_COLUMNS, customerRecord } from './formats/customer-csv.ts';
import { INVENTORY_COLUMNS, inventoryRecord } from '../domain/inventory-csv.ts';
import { ORDER_COLUMNS, orderRecords } from './formats/order-csv.ts';
import { PRODUCT_COLUMNS, productRecords } from '../domain/product-csv.ts';
import { CsvFileWriter, jobFileKey } from './files.ts';
import { type BulkInventory, EMPTY_SUMMARY } from './ports.ts';
import type { JobRunner, RunningJob } from './run.ts';

const PAGE = 100;

/** What a page of an export writes, and how many products, rows or orders that is. */
export interface ExportPage {
  readonly records: readonly (readonly string[])[];
  readonly items: number;
}

/** The rows of an export, its header first, each page read in a unit of work of its own. */
type ExportRows = (running: RunningJob) => AsyncGenerator<ExportPage>;

const header = (columns: readonly string[]): ExportPage => ({ records: [columns], items: 0 });

const STATUSES = ['draft', 'active', 'archived'] as const;
const STOCK = ['in_stock', 'out_of_stock'] as const;

type ExportFilterKey = 'q' | 'status' | 'vendor' | 'productType' | 'tag' | 'collectionId' | 'stock';

function oneOf<T extends string>(values: readonly T[], value: string | undefined): T | null {
  return values.find((candidate) => candidate === value) ?? null;
}

function uuidOf(prefix: IdPrefix, id: string | undefined): Uuid | null {
  const decoded = id === undefined ? null : decodeTypeId(prefix, id);
  return decoded?.ok === true ? decoded.value : null;
}

/** The product list's filters from the job's parameters, as the contract checked them. */
export function exportFiltersOf(
  filters: Readonly<Partial<Record<ExportFilterKey, string>>> = {},
): ExportFilters {
  return {
    search: filters.q ?? null,
    status: oneOf(STATUSES, filters.status),
    vendor: filters.vendor ?? null,
    productType: filters.productType ?? null,
    tag: filters.tag ?? null,
    collectionId: uuidOf(ID_PREFIXES.collection, filters.collectionId),
    stock: oneOf(STOCK, filters.stock),
  };
}

/** Writes the file, then stores it; a cancelled or failed export stores nothing. */
class CsvExportRunner implements JobRunner {
  readonly #rows: ExportRows;

  constructor(rows: ExportRows) {
    this.#rows = rows;
  }

  async run(running: RunningJob): Promise<void> {
    if (running.job.progressCurrent > 0) {
      await running.update({ progressCurrent: 0, summary: EMPTY_SUMMARY });
    }
    const key = jobFileKey(running.storeId, running.job.id, 'result');
    const file = new CsvFileWriter(running.deps.files.writer(key));
    let total = 0;
    try {
      for await (const { items, records } of this.#rows(running)) {
        for (const record of records) await file.write(record);
        if (items === 0) continue;
        total += items;
        await running.advance({
          current: total,
          summary: { ...EMPTY_SUMMARY, created: items },
          issues: [],
        });
      }
      await file.finish();
    } catch (error) {
      await file.abort();
      throw error;
    }
    await running.update({ resultKey: key, progressTotal: total });
  }
}

export async function* productRows(running: RunningJob): AsyncGenerator<ExportPage> {
  const { deps, storeId } = running;
  const filters = exportFiltersOf(running.job.params.filters);
  const exponent = await deps.currency.exponentOf(storeId);
  yield header(PRODUCT_COLUMNS);
  let after: { value: Date; id: Uuid } | null = null;
  for (;;) {
    const position: { value: Date; id: Uuid } | null = after;
    const page: readonly ExportedProduct[] = await running.inStore(() =>
      deps.catalog.exportPage(filters, position, PAGE),
    );
    yield {
      records: page.flatMap((product) => [...productRecords(product, exponent)]),
      items: page.length,
    };
    const last: ExportedProduct | undefined = page.at(-1);
    if (last === undefined || page.length < PAGE) return;
    after = { value: last.createdAt, id: last.id };
  }
}

export async function* inventoryRows(running: RunningJob): AsyncGenerator<ExportPage> {
  const { deps } = running;
  const wanted = running.job.params.locationId ?? null;
  const locations = (await running.inStore(() => deps.inventory.locations())).filter(
    ({ id }) => wanted === null || id === wanted,
  );
  yield header(INVENTORY_COLUMNS);
  for (const location of locations) {
    let after: Uuid | null = null;
    do {
      const position: Uuid | null = after;
      const page: Awaited<ReturnType<BulkInventory['levels']>> = await running.inStore(() =>
        deps.inventory.levels(location.id, position, PAGE),
      );
      yield {
        records: page.levels.map((level) => inventoryRecord({ ...level, location: location.name })),
        items: page.levels.length,
      };
      after = page.last;
    } while (after !== null);
  }
}

type CustomerFilterKey = 'q' | 'state' | 'marketing' | 'tag' | 'segmentId';

/** The customer list's filters from the job's parameters, as the contract checked them. */
function customerFiltersOf(
  filters: Readonly<Partial<Record<CustomerFilterKey, string>>> = {},
): CustomerExportFilter {
  return {
    search: filters.q ?? null,
    state: oneOf(['guest', 'registered', 'disabled'], filters.state),
    marketing: oneOf(['subscribed', 'not_subscribed'], filters.marketing),
    tag: filters.tag ?? null,
    segmentId: uuidOf(ID_PREFIXES.segment, filters.segmentId),
  };
}

/** Customers with their consent and default address (CUS-005, MKT-003). */
export async function* customerRows(running: RunningJob): AsyncGenerator<ExportPage> {
  const { deps, storeId } = running;
  const filters = customerFiltersOf(running.job.params.filters);
  const exponent = await deps.currency.exponentOf(storeId);
  yield header(CUSTOMER_COLUMNS);
  let after: { value: Date; id: Uuid } | null = null;
  for (;;) {
    const position: { value: Date; id: Uuid } | null = after;
    const page: readonly ExportedCustomer[] = await running.inStore(() =>
      deps.customers.exportPage(filters, position, PAGE),
    );
    yield {
      records: page.map((customer) => customerRecord(customer, exponent)),
      items: page.length,
    };
    const last = page.at(-1)?.customer;
    if (last === undefined || page.length < PAGE) return;
    after = { value: last.createdAt, id: last.id };
  }
}

type OrderFilterKey =
  | 'q'
  | 'status'
  | 'financialStatus'
  | 'fulfillmentStatus'
  | 'tag'
  | 'customerId'
  | 'placedFrom'
  | 'placedBefore';

/** The order list's filters from the job's parameters, as the contract checked them. */
function orderFiltersOf(
  filters: Readonly<Partial<Record<OrderFilterKey, string>>> = {},
): OrderExportFilter {
  const { placedBefore, placedFrom } = filters;
  return {
    search: filters.q,
    status: oneOf(ORDER_STATUS_VALUES, filters.status) ?? undefined,
    financialStatus: oneOf(ORDER_FINANCIAL_STATUS_VALUES, filters.financialStatus) ?? undefined,
    fulfillmentStatus:
      oneOf(ORDER_FULFILLMENT_STATUS_VALUES, filters.fulfillmentStatus) ?? undefined,
    tag: filters.tag,
    customerId: uuidOf(ID_PREFIXES.customer, filters.customerId) ?? undefined,
    placedAt: {
      ...(placedFrom === undefined ? {} : { gte: new Date(placedFrom) }),
      ...(placedBefore === undefined ? {} : { lt: new Date(placedBefore) }),
    },
  };
}

/** Orders, a row for each item (ORD-007). */
export async function* orderRows(running: RunningJob): AsyncGenerator<ExportPage> {
  const { deps, storeId } = running;
  const filters = orderFiltersOf(running.job.params.filters);
  const exponent = await deps.currency.exponentOf(storeId);
  yield header(ORDER_COLUMNS);
  let after: { value: Date; id: Uuid } | null = null;
  for (;;) {
    const position: { value: Date; id: Uuid } | null = after;
    const page: readonly ExportedOrder[] = await running.inStore(() =>
      deps.orders.exportPage(filters, position, PAGE),
    );
    yield {
      records: page.flatMap((order) => [...orderRecords(order, exponent)]),
      items: page.length,
    };
    const last = page.at(-1)?.order;
    if (last === undefined || page.length < PAGE) return;
    after = { value: last.placedAt, id: last.id };
  }
}

/** The audit log's filters from the job's parameters, as the contract checked them. */
function auditFiltersOf(filters: Readonly<Record<string, string>> = {}): AuditFilter {
  const { actorId, area, occurredBefore, occurredFrom } = filters;
  return {
    actorId: uuidOf(ID_PREFIXES.user, actorId) ?? undefined,
    area,
    occurredFrom: occurredFrom === undefined ? undefined : new Date(occurredFrom),
    occurredBefore: occurredBefore === undefined ? undefined : new Date(occurredBefore),
  };
}

/** The audit log, a row for each entry (IDN-008). */
export async function* auditRows(running: RunningJob): AsyncGenerator<ExportPage> {
  const { deps } = running;
  const filters = auditFiltersOf(running.job.params.filters);
  yield header(AUDIT_COLUMNS);
  let after: { readonly at: Date; readonly id: Uuid } | null = null;
  for (;;) {
    const position: { readonly at: Date; readonly id: Uuid } | null = after;
    const page: readonly AuditView[] = await running.inStore(() =>
      deps.audit.page(filters, position, PAGE),
    );
    yield { records: page.map(auditRecord), items: page.length };
    const last = page.at(-1);
    if (last === undefined || page.length < PAGE) return;
    after = { at: last.occurredAt, id: last.id };
  }
}

export const productExportRunner = new CsvExportRunner(productRows);
export const inventoryExportRunner = new CsvExportRunner(inventoryRows);
export const customerExportRunner = new CsvExportRunner(customerRows);
export const orderExportRunner = new CsvExportRunner(orderRows);
export const auditExportRunner = new CsvExportRunner(auditRows);
