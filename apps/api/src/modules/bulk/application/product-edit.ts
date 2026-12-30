// The same changes to many products (CAT-006; P8.7.5). Products are taken in the order they were
// made, each written in a unit of work together with the job's position, so that a job whose
// worker stopped goes on after the last one: a price is never raised twice. Those made after the
// job are left alone. A product that cannot be changed is reported, and the others go on.
import { type CurrencyCode, money, type Uuid } from '@sb/core';
import { changePrice } from '@sb/pricing';

import type { ExportedProduct, ImportedVariant, ProductImport } from '../../catalog/index.ts';
import { exportFiltersOf } from './exports.ts';
import { type BulkSummary, EMPTY_SUMMARY, type ProductEdit, type RowIssue } from './ports.ts';
import type { JobRunner, RunningJob } from './run.ts';

const PAGE = 50;

interface Position {
  readonly value: Date;
  readonly id: Uuid;
}

function positionOf(written: string | null): Position | null {
  const [value, id] = written?.split('|') ?? [];
  // Verified boundary: only this runner writes positions.
  return value === undefined || id === undefined
    ? null
    : { value: new Date(value), id: id as Uuid };
}

const lower = (text: string): string => text.toLowerCase();

function tagsAfter(tags: readonly string[], { addTags = [], removeTags = [] }: ProductEdit) {
  const removed = new Set(removeTags.map(lower));
  const kept = tags.filter((tag) => !removed.has(lower(tag)));
  const known = new Set(kept.map(lower));
  return [...kept, ...addTags.filter((tag) => !known.has(lower(tag)))];
}

/** The product with the changes, or `price_below_zero`. */
function edited(
  product: ExportedProduct,
  edit: ProductEdit,
  currency: CurrencyCode,
): ProductImport | 'price_below_zero' {
  const { status, vendor, productType, price, compareAtPrice } = edit;
  const variants: ImportedVariant[] = [];
  for (const { sku, optionValues, priceAmount } of product.variants) {
    const changed =
      price === undefined ? undefined : changePrice(money(priceAmount, currency), price);
    if (changed === null) return 'price_below_zero';
    variants.push({
      sku,
      optionValues,
      ...(changed === undefined ? {} : { priceAmount: changed.amount }),
      ...(compareAtPrice === undefined
        ? {}
        : { compareAtAmount: compareAtPrice === 'clear' ? null : priceAmount }),
    });
  }
  return {
    handle: product.handle,
    ...(status === undefined ? {} : { status }),
    ...(vendor === undefined ? {} : { vendor }),
    ...(productType === undefined ? {} : { productType }),
    ...(edit.addTags === undefined && edit.removeTags === undefined
      ? {}
      : { tags: tagsAfter(product.tags, edit) }),
    ...(price === undefined && compareAtPrice === undefined ? {} : { variants }),
  };
}

export class ProductEditRunner implements JobRunner {
  async run(running: RunningJob): Promise<void> {
    const { deps } = running;
    const { filters, productIds } = running.job.params;
    const query = {
      ...exportFiltersOf(filters),
      ...(productIds === undefined ? {} : { ids: productIds }),
    };
    const currency = await deps.currency.of(running.storeId);
    for (;;) {
      const after = positionOf(running.job.position);
      const page = await running.inStore(() => deps.catalog.exportPage(query, after, PAGE));
      for (const { id, createdAt } of page) {
        if (createdAt > running.job.createdAt) return;
        await this.#edit(running, id, currency);
        running.stopIfAsked();
      }
      if (page.length < PAGE) return;
    }
  }

  /** Reads the product again and writes it, in one unit with the job's position. */
  async #edit(running: RunningJob, id: Uuid, currency: CurrencyCode): Promise<void> {
    const { deps, job, storeId } = running;
    const current = job.progressCurrent + 1;
    await running.inStore(async () => {
      const [product] = await deps.catalog.exportPage({ ...exportFiltersOf(), ids: [id] }, null, 1);
      let outcome: keyof BulkSummary = 'unchanged';
      const issues: RowIssue[] = [];
      const refuse = (column: string | null, message: string) => {
        outcome = 'failed';
        issues.push({ line: current, item: product?.handle ?? '', column, message });
      };
      // Deleted meanwhile: there is nothing left to change.
      if (product !== undefined) {
        const next = edited(product, job.params.changes ?? {}, currency);
        if (next === 'price_below_zero') {
          refuse('Variant Price', 'The price would fall below zero.');
        } else {
          const written = await deps.catalog.importProduct(storeId, next);
          if (written.ok) outcome = written.value.kind;
          else {
            const [issue] = written.error.issues;
            refuse(issue?.path ?? null, issue?.message ?? written.error.message);
          }
        }
      }
      await running.advanceInUnit({
        current,
        ...(product === undefined
          ? {}
          : { position: `${product.createdAt.toISOString()}|${product.id}` }),
        summary: { ...EMPTY_SUMMARY, [outcome]: 1 },
        issues,
      });
    });
  }
}
