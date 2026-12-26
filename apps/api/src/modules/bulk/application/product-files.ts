// The products of an import's file (P2.7.3, P6.10.1): of the platform's own format, or of Shopify or
// WooCommerce through their mapping layers. Either way a product arrives as the same draft, with the
// names the file has for its columns, so the runner need not know where a file comes from.
import { importColumns } from '@sb/contracts';
import { err, ok, type Result } from '@sb/core';

import type { CsvRow } from '../domain/csv.ts';
import type { ForeignProduct, ForeignProducts } from './formats/foreign-products.ts';
import { columnsProblem, type ForeignIssue, UnreadColumns } from './formats/foreign-table.ts';
import { mappedHeader } from './formats/own-columns.ts';
import {
  type ProductDraft,
  ProductGrouper,
  productHeader,
  type RowProblem,
} from '../domain/product-csv.ts';
import { shopifyProducts } from './formats/shopify-products.ts';
import { wooCommerceProducts } from './formats/woocommerce-products.ts';
import type { BulkParams } from './ports.ts';

export interface ProductItem {
  readonly draft: ProductDraft;
  /** What another platform's file says beyond the draft. */
  readonly foreign: ForeignProduct | null;
  /** The file's name for a column of the own format. */
  readonly columnOf: (column: string | null) => string | null;
  readonly problem: (issue: ForeignIssue) => RowProblem;
}

export interface ProductFile {
  /**
   * The products, in the same order each time; `rows` opens the file after its header. Products of
   * the first `done` rows may be left out or come with a draft nobody reads.
   */
  readonly items: (
    rows: () => AsyncIterable<CsvRow>,
    exponent: number,
    done: number,
  ) => AsyncGenerator<ProductItem>;
  readonly unread: UnreadColumns | null;
}

export function productFile(
  header: readonly string[],
  params: BulkParams,
  now: Date,
): Result<ProductFile, string> {
  const source = params.source ?? 'storebuilder';
  const columns = importColumns('product_import', source, header, params.columns);
  if (source === 'storebuilder') {
    // Toman in a file of rials: an amount has one digit more before its decimals.
    return ownFile(mappedHeader('product_import', columns), params.amountsIn === 'toman' ? 1 : 0);
  }
  const problem = columnsProblem('product_import', source, columns);
  if (problem !== null) return err(problem);
  const layer = (source === 'shopify' ? shopifyProducts : wooCommerceProducts)(columns, {
    amountsIn: params.amountsIn ?? 'currency',
    now,
  });
  return ok({ items: foreignItems(layer), unread: new UnreadColumns(columns) });
}

function ownFile(
  { names, columnOf }: ReturnType<typeof mappedHeader>,
  shift: number,
): Result<ProductFile, string> {
  const header = productHeader(names);
  if (!header.ok) return err(header.error);
  const item = (draft: ProductDraft): ProductItem => ({
    draft,
    foreign: null,
    columnOf,
    problem: () => {
      throw new Error('The own format has no remarks of another platform');
    },
  });
  return ok({
    unread: null,
    items: async function* (rows, exponent, done) {
      const grouper = new ProductGrouper(header.value, exponent + shift);
      let position = 0;
      for await (const row of rows()) {
        position += 1;
        // Imported before the job resumed: only the handles are remembered.
        if (position <= done) {
          grouper.skip(row);
          if (position === done) yield item(imported(done));
        } else yield* grouper.push(row).map(item);
      }
      yield* grouper.end().map(item);
    },
  });
}

/** Stands for the rows of a job that resumed, so that the rows add up. */
function imported(rowCount: number): ProductDraft {
  return { handle: '', lines: { first: 0, last: 0 }, rowCount, variants: [], issues: [] };
}

function foreignItems(layer: ForeignProducts): ProductFile['items'] {
  const header = productHeader(layer.columns);
  if (!header.ok) throw new Error(header.error);
  return async function* (rows, exponent) {
    for await (const foreign of layer.products(rows)) {
      const { handle, firstLine, rowCount } = foreign;
      const grouper = new ProductGrouper(header.value, exponent);
      for (const row of foreign.rows) grouper.push(row);
      const [read] = grouper.end();
      const none = { lines: { first: firstLine, last: firstLine }, variants: [], issues: [] };
      yield {
        draft: { ...(read ?? none), handle, rowCount },
        foreign,
        columnOf: (column) => (column === null ? null : layer.columnOf(column)),
        problem: layer.problem,
      };
    }
  };
}
