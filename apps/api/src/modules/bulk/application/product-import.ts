// A product import (CAT-008; P2.7.3). The file is read twice as it streams: once to count its rows
// and refuse one that is too long before anything changes, then to import it, a product at a time.
// Each product's images are fetched first, through the hardened fetcher, outside any unit of work;
// then the product is written and the job's progress recorded in one unit, so a resumed job never
// imports a product twice. A product with a problem is left out and its rows reported; the rest
// go on. A dry run checks everything, images included, and rolls each product back. A file of another
// platform is read through its mapping layer (`product-files.ts`), which also says what is on hand.
import {
  BULK_IMPORT_MAX_BYTES,
  BULK_IMPORT_MAX_ROWS,
  PRODUCT_MEDIA_MAX,
  UpdateProductRequest,
} from '@sb/contracts';
import { type AppError, omit, type Result, type Uuid } from '@sb/core';

import type { ImportedVariant, ImportOutcome, ProductImport } from '../../catalog/index.ts';
import type { CsvRow } from '../domain/csv.ts';
import type {
  CellIssue,
  ImageRef,
  ProductDraft,
  RowProblem,
  VariantDraft,
} from '../domain/product-csv.ts';
import { csvRows, jobFileKey, NotCsv, writeRedirects } from './files.ts';
import { type BulkSummary, EMPTY_SUMMARY, type RowIssue } from './ports.ts';
import { type ProductFile, productFile, type ProductItem } from './product-files.ts';
import { JobFailed, type JobRunner, rolledBack, type RunningJob } from './run.ts';

/** Images fetched in this run, by address: a file names the same image for many products. */
const IMAGE_CACHE_MAX = 10_000;

/** Where an issue of the catalog or the contract points, as a column of the file. */
const COLUMN_OF_FIELD: Readonly<Record<string, string>> = Object.freeze({
  title: 'Title',
  handle: 'Handle',
  descriptionHtml: 'Description',
  status: 'Status',
  vendor: 'Vendor',
  productType: 'Product Type',
  tags: 'Tags',
  'seo.title': 'SEO Title',
  'seo.description': 'SEO Description',
  media: 'Image URLs',
  sku: 'Variant SKU',
  barcode: 'Variant Barcode',
  price: 'Variant Price',
  compareAtPrice: 'Variant Compare At Price',
  cost: 'Variant Cost',
  weightGrams: 'Variant Weight (g)',
  lowStockThreshold: 'Variant Low Stock Threshold',
  mediaId: 'Variant Image',
  optionValues: 'Option1 Value',
});

/** The row and column a field path (`variants[2].sku`, `options[1].name`) points at. */
function placeOf(
  draft: Pick<ProductDraft, 'lines' | 'variants'>,
  path: string,
): { readonly line: number; readonly column: string | null } {
  const variant = /^variants\[(\d+)\]\.?(.*)$/u.exec(path);
  if (variant !== null) {
    const line = draft.variants[Number(variant[1])]?.line ?? draft.lines.first;
    const field = (variant[2] ?? '').split(/[.[]/u)[0] ?? '';
    return { line, column: COLUMN_OF_FIELD[field] ?? null };
  }
  const option = /^options\[(\d+)\]\.?(\w*)/u.exec(path);
  if (option !== null) {
    const position = Number(option[1]) + 1;
    return {
      line: draft.lines.first,
      column: `Option${String(position)} ${option[2] === 'values' ? 'Value' : 'Name'}`,
    };
  }
  const field = path.startsWith('seo.')
    ? (path.split('[')[0] ?? path)
    : (path.split(/[.[]/u)[0] ?? '');
  return { line: draft.lines.first, column: COLUMN_OF_FIELD[field] ?? null };
}

/** Drops `undefined` fields. */
function defined<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined)) as T;
}

/** The problems the API's contract would find in the product, as cell issues. */
function contractIssues(draft: ProductDraft): CellIssue[] {
  const price = (amount: number | null | undefined) =>
    amount === undefined ? undefined : amount === null ? null : { amount };
  const body = defined({
    title: draft.title,
    handle: draft.handle,
    descriptionHtml: draft.descriptionHtml,
    status: draft.status,
    vendor: draft.vendor,
    productType: draft.productType,
    tags: draft.tags,
    seo:
      draft.seoTitle === undefined && draft.seoDescription === undefined
        ? undefined
        : defined({ title: draft.seoTitle, description: draft.seoDescription }),
    options: draft.options,
    variants: draft.variants.map((variant) =>
      defined({
        optionValues: variant.optionValues,
        sku: variant.sku,
        barcode: variant.barcode,
        price: price(variant.priceAmount),
        compareAtPrice: price(variant.compareAtAmount),
        cost: price(variant.costAmount),
        weightGrams: variant.weightGrams,
        lowStockThreshold: variant.lowStockThreshold,
      }),
    ),
  });
  const parsed = UpdateProductRequest.safeParse(body);
  const issues: CellIssue[] = [];
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const path = issue.path
        .map((part, index) =>
          typeof part === 'number'
            ? `[${String(part)}]`
            : `${index === 0 ? '' : '.'}${String(part)}`,
        )
        .join('');
      const place = placeOf(draft, path);
      issues.push({
        line: place.line,
        column: place.column as CellIssue['column'],
        code: 'invalid',
        message: issue.message,
      });
    }
  }
  if ((draft.images?.length ?? 0) > PRODUCT_MEDIA_MAX) {
    issues.push({
      line: draft.lines.first,
      column: 'Image URLs',
      code: 'invalid',
      message: `A product has at most ${String(PRODUCT_MEDIA_MAX)} images.`,
    });
  }
  return issues;
}

function rowIssue(
  draft: Pick<ProductDraft, 'handle'>,
  issue: { line: number; column: string | null; message: string },
): RowIssue {
  return { line: issue.line, item: draft.handle, column: issue.column, message: issue.message };
}

type ImageOutcome = Result<Uuid | null, string>;

function invalidHeader(line: number, message: string): JobFailed {
  return new JobFailed('invalid_header', { line, item: '', column: null, message });
}

export class ProductImportRunner implements JobRunner {
  /** The most data rows a file may have; configurable for tests. */
  readonly #maxRows: number;

  constructor(options: { readonly maxRows?: number } = {}) {
    this.#maxRows = options.maxRows ?? BULK_IMPORT_MAX_ROWS;
  }

  async run(running: RunningJob): Promise<void> {
    const { job, deps } = running;
    const { inputKey } = job;
    if (inputKey === null) throw new JobFailed('file_missing');
    const { total, file, unread } = await this.#scan(running, inputKey);
    if (job.progressTotal !== total) await running.update({ progressTotal: total });
    if (unread.length > 0 && job.progressCurrent === 0 && job.issueCount === 0) {
      await running.advance({ current: 0, summary: EMPTY_SUMMARY, issues: unread });
    }
    const exponent = await deps.currency.exponentOf(running.storeId);
    const images = new Map<string, ImageOutcome>();
    const redirects: [from: string, to: string][] = [];
    const start = job.progressCurrent;
    let position = 0;
    const open = async function* (): AsyncGenerator<CsvRow> {
      const opened = await deps.files.open(inputKey);
      if (opened === null) throw new JobFailed('file_missing');
      let isHeader = true;
      for await (const row of csvRows(opened.body)) {
        if (!isHeader) yield row;
        isHeader = false;
      }
    };
    try {
      for await (const item of file.items(open, exponent, start)) {
        position += item.draft.rowCount;
        const oldPath = item.foreign?.oldPath ?? null;
        const isDone = position <= start;
        const isKept = isDone || (await this.#product(running, item, position, images));
        if (isKept && oldPath !== null) redirects.push([oldPath, `/products/${item.draft.handle}`]);
      }
    } catch (error) {
      if (error instanceof NotCsv) throw new JobFailed('not_csv', notCsvIssue(error));
      throw error;
    }
    if (redirects.length > 0 && !job.dryRun) {
      const resultKey = jobFileKey(running.storeId, job.id, 'result');
      await writeRedirects(deps.files.writer(resultKey), redirects);
      await running.update({ resultKey });
    }
  }

  /** What the file is: CSV, not too long, with a header that can be read; and its data rows. */
  async #scan(
    running: RunningJob,
    key: string,
  ): Promise<{
    readonly total: number;
    readonly file: ProductFile;
    readonly unread: readonly RowIssue[];
  }> {
    const opened = await running.deps.files.open(key);
    if (opened === null) throw new JobFailed('file_missing');
    if (opened.byteSize > BULK_IMPORT_MAX_BYTES) throw new JobFailed('file_too_large');
    let total = 0;
    let file: ProductFile | null = null;
    try {
      for await (const row of csvRows(opened.body)) {
        if (file === null) {
          const parsed = productFile(row.fields, running.job.params, running.deps.clock.now());
          if (!parsed.ok) throw invalidHeader(row.line, parsed.error);
          file = parsed.value;
          continue;
        }
        total += 1;
        file.unread?.see(row);
        if (total > this.#maxRows) {
          throw new JobFailed('too_many_rows', {
            line: 0,
            item: '',
            column: null,
            message: `A file has at most ${String(this.#maxRows)} rows besides its header.`,
          });
        }
      }
    } catch (error) {
      if (error instanceof NotCsv) throw new JobFailed('not_csv', notCsvIssue(error));
      throw error;
    }
    if (file === null) throw invalidHeader(1, 'The file is empty: it needs a header row.');
    const unread = (file.unread?.problems(1) ?? []).map((problem) => ({ ...problem, item: '' }));
    return { total, file, unread };
  }

  /** Imports the product; whether the store has it now, or would in a dry run. */
  async #product(
    running: RunningJob,
    item: ProductItem,
    position: number,
    cache: Map<string, ImageOutcome>,
  ): Promise<boolean> {
    const { draft, foreign, columnOf } = item;
    const inFile = <T extends { readonly column: string | null }>(issue: T) => ({
      ...issue,
      column: columnOf(issue.column),
    });
    const failed = async (issues: readonly RowProblem[]): Promise<false> => {
      await running.advance({
        current: position,
        summary: { ...EMPTY_SUMMARY, failed: 1 },
        issues: issues.map((issue) => rowIssue(draft, issue)),
      });
      return false;
    };
    const refusal = foreign?.refusal ?? null;
    if (refusal !== null) return failed([item.problem(refusal)]);

    const cellIssues = draft.issues.length > 0 ? draft.issues : contractIssues(draft);
    if (cellIssues.length > 0) return failed(cellIssues.map(inFile));

    const resolved = await this.#images(running, item, cache);
    if (!resolved.ok) return failed(resolved.error.map(inFile));
    const product = productOf(draft, resolved.value);

    const { deps, storeId } = running;
    const notices = (foreign?.notices ?? []).map((notice) => rowIssue(draft, item.problem(notice)));
    const write = async (): Promise<Result<ImportOutcome, AppError>> => {
      const outcome = await deps.catalog.importProduct(storeId, product);
      // Only a new product's: the quantities of one the store has are its own by now.
      if (outcome.ok && outcome.value.kind === 'created') {
        await this.#stock(running, outcome.value.variantIds, foreign?.onHand ?? []);
      }
      return outcome;
    };
    const record = async (outcome: Result<ImportOutcome, AppError>) => {
      const summary: BulkSummary = outcome.ok
        ? { ...EMPTY_SUMMARY, [outcome.value.kind]: 1 }
        : { ...EMPTY_SUMMARY, failed: 1 };
      const issues = outcome.ok ? notices : catalogIssues(draft, outcome.error).map(inFile);
      await running.advanceInUnit({ current: position, summary, issues });
      return outcome.ok;
    };
    let isKept: boolean;
    if (running.job.dryRun) {
      const outcome = await rolledBack(running.inStore, write);
      isKept = await running.inStore(() => record(outcome));
    } else {
      isKept = await running.inStore(async () => record(await write()));
    }
    running.stopIfAsked();
    return isKept;
  }

  /** In the open unit: the quantities another platform's file gives, at the default location. */
  async #stock(
    running: RunningJob,
    variantIds: readonly Uuid[],
    onHand: readonly (number | null)[],
  ): Promise<void> {
    const { inventory } = running.deps;
    const counted = variantIds.flatMap((variantId, index) => {
      const quantity = onHand[index] ?? 0;
      return quantity > 0 ? [{ variantId, quantity }] : [];
    });
    if (counted.length === 0) return;
    const location = (await inventory.locations()).find(({ isDefault }) => isDefault);
    if (location === undefined) return;
    for (const { variantId, quantity } of counted) {
      const set = await inventory.setOnHand(
        location.id,
        variantId,
        quantity,
        running.job.createdBy,
      );
      // A new variant that is counted takes any quantity from none up.
      if (!set.ok) throw new Error(`The stock of a new variant was refused: ${set.error}`);
    }
  }

  /**
   * The media of each image position: an image of the library named by its identifier, or one
   * fetched from its address. In a dry run, an image not yet in the library has no identifier.
   */
  async #images(
    running: RunningJob,
    { draft, foreign }: ProductItem,
    cache: Map<string, ImageOutcome>,
  ): Promise<
    Result<
      readonly (Uuid | null)[] | undefined,
      { line: number; column: string; message: string }[]
    >
  > {
    const refs: readonly ImageRef[] | undefined = draft.images;
    if (refs === undefined) return { ok: true, value: undefined };
    const { deps } = running;
    const named = refs.flatMap(({ id }) => (id === null ? [] : [id]));
    const ready =
      named.length === 0
        ? new Set<Uuid>()
        : await running.inStore(() => deps.media.readyImages(named));
    const positions: (Uuid | null)[] = [];
    const issues: { line: number; column: string; message: string }[] = [];
    for (const [index, ref] of refs.entries()) {
      const label = `Image ${String(index + 1)}`;
      if (ref.id !== null && ready.has(ref.id)) {
        positions.push(ref.id);
        continue;
      }
      if (ref.url === null) {
        issues.push({
          line: draft.lines.first,
          column: 'Image IDs',
          message: `${label} is not a ready image of the store’s media library.`,
        });
        continue;
      }
      let outcome = cache.get(ref.url);
      if (outcome === undefined) {
        outcome = await this.#fetchImage(running, ref.url, foreign?.altTexts[index] ?? null);
        if (cache.size < IMAGE_CACHE_MAX) cache.set(ref.url, outcome);
      }
      if (outcome.ok) positions.push(outcome.value);
      else {
        issues.push({
          line: draft.lines.first,
          column: 'Image URLs',
          message: `${label}: ${outcome.error}`,
        });
      }
    }
    return issues.length > 0 ? { ok: false, error: issues } : { ok: true, value: positions };
  }

  async #fetchImage(running: RunningJob, url: string, alt: string | null): Promise<ImageOutcome> {
    const { deps, storeId } = running;
    const fetched = await deps.fetcher.fetch(url);
    if (!fetched.ok) return { ok: false, error: `could not be fetched (${fetched.error}).` };
    const bytes = fetched.value;
    if (running.job.dryRun) {
      const checked = deps.media.checkImage(bytes);
      if (!checked.ok)
        return { ok: false, error: `is not an image the library takes (${checked.error}).` };
      return { ok: true, value: await running.inStore(() => deps.media.findByContent(bytes)) };
    }
    const filename = decodeURIComponent(new URL(url).pathname.split('/').at(-1) ?? '') || 'image';
    const imported = await deps.media.importImage(
      storeId,
      { bytes, filename, alt },
      running.inStore,
    );
    return imported.ok
      ? { ok: true, value: imported.value.id }
      : {
          ok: false,
          error:
            imported.error === 'storage_full'
              ? 'does not fit: the plan has no more room for media.'
              : `is not an image the library takes (${imported.error}).`,
        };
  }
}

function notCsvIssue(error: NotCsv): RowIssue {
  return { line: error.line ?? 0, item: '', column: null, message: error.message };
}

/** The catalog's problems with the product, as rows of the file. */
function catalogIssues(draft: ProductDraft, error: AppError): RowIssue[] {
  if (error.issues.length === 0) {
    return [rowIssue(draft, { line: draft.lines.first, column: null, message: error.message })];
  }
  return error.issues.map((issue) => {
    const place = placeOf(draft, issue.path);
    return rowIssue(draft, { ...place, message: issue.message });
  });
}

/** The draft as the catalog takes it, with the media of its image positions. */
function productOf(
  draft: ProductDraft,
  positions: readonly (Uuid | null)[] | undefined,
): ProductImport {
  const mediaOf = (variant: VariantDraft): Uuid | null | undefined => {
    if (variant.image === undefined) return undefined;
    if (variant.image === null) return null;
    // A dry run's image not yet in the library: the variant's image is left as it is.
    return positions?.[variant.image - 1] ?? undefined;
  };
  const variants = draft.variants.map((variant): ImportedVariant => {
    const fields = omit(variant, ['line', 'image']);
    return defined({ ...fields, mediaId: mediaOf(variant) }) as ImportedVariant;
  });
  return defined({
    handle: draft.handle,
    title: draft.title,
    descriptionHtml: draft.descriptionHtml,
    status: draft.status,
    vendor: draft.vendor,
    productType: draft.productType,
    tags: draft.tags,
    seoTitle: draft.seoTitle,
    seoDescription: draft.seoDescription,
    options: draft.options,
    variants,
    mediaIds: positions?.flatMap((id) => (id === null ? [] : [id])),
  }) as ProductImport;
}
