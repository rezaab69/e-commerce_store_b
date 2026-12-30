// In-memory adapters for the bulk module's use cases. A step (`inStore`) behaves as a unit of
// work: when it throws, everything it changed is put back, so a dry run's rollback is real here.
// The catalog, media and inventory are small fakes with the behaviour the bulk module relies on;
// the integration tests run the real modules.
import { createHash } from 'node:crypto';

import {
  appError,
  createUuidV7Generator,
  err,
  manualClock,
  type ManualClock,
  ok,
  type Uuid,
  validationError,
} from '@sb/core';

import type { ExportedProduct, ImportOutcome, ProductImport } from '../../catalog/index.ts';
import type { CustomerImport, ExportedCustomer } from '../../customers/index.ts';
import type { AuditView } from '../../audit/index.ts';
import type { MediaFile } from '../../media/index.ts';
import type { ExportedOrder } from '../../orders/index.ts';
import type {
  BulkDependencies,
  BulkJobChanges,
  BulkJobKind,
  BulkJobRecord,
  BulkJobRepository,
  BulkLevel,
  BulkLocation,
  BulkProgress,
  FileWriter,
  InStore,
  NewBulkJob,
  RowIssue,
} from '../application/ports.ts';
import { EMPTY_SUMMARY } from '../application/ports.ts';

export const TEST_STORE = '0193a9c4-1a2b-7c3d-8e4f-5a6b7c8d9e0f' as Uuid;
// nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_username -- the identifier of a test bed's user, not a credential
export const TEST_USER = '0193a9c4-1a2b-7c3d-8e4f-5a6b7c8d9e10' as Uuid;

const ISSUES_KEPT = 10_000;

interface StoredJob extends BulkJobRecord {
  readonly issues: readonly RowIssue[];
}

class InMemoryJobs implements BulkJobRepository {
  rows = new Map<Uuid, StoredJob>();
  claimLocks = 0;

  insert(job: NewBulkJob): Promise<BulkJobRecord> {
    const record: StoredJob = {
      ...job,
      resultKey: null,
      errorReportKey: null,
      progressCurrent: 0,
      progressTotal: null,
      position: null,
      summary: EMPTY_SUMMARY,
      issueCount: 0,
      failureReason: null,
      cancelRequestedAt: null,
      updatedAt: job.createdAt,
      startedAt: null,
      finishedAt: null,
      issues: [],
    };
    this.rows.set(job.id, record);
    return Promise.resolve(record);
  }

  find(id: Uuid): Promise<BulkJobRecord | null> {
    return Promise.resolve(this.rows.get(id) ?? null);
  }

  lock(id: Uuid): Promise<BulkJobRecord | null> {
    return this.find(id);
  }

  list(query: {
    readonly kinds: readonly BulkJobKind[];
    readonly after: { readonly createdAt: Date; readonly id: Uuid } | null;
    readonly limit: number;
  }): Promise<readonly BulkJobRecord[]> {
    const key = (job: { createdAt: Date; id: Uuid }) => `${job.createdAt.toISOString()}|${job.id}`;
    const after = query.after === null ? null : key(query.after);
    return Promise.resolve(
      [...this.rows.values()]
        .filter((job) => query.kinds.includes(job.kind))
        .sort((a, b) => key(b).localeCompare(key(a)))
        .filter((job) => after === null || key(job) < after)
        .slice(0, query.limit),
    );
  }

  update(id: Uuid, changes: BulkJobChanges, now: Date): Promise<BulkJobRecord> {
    const job = this.rows.get(id);
    if (job === undefined) throw new Error(`No job ${id}`);
    const next = { ...job, ...changes, updatedAt: now };
    this.rows.set(id, next);
    return Promise.resolve(next);
  }

  advance(id: Uuid, progress: BulkProgress, now: Date): Promise<BulkJobRecord> {
    const job = this.rows.get(id);
    if (job === undefined) throw new Error(`No job ${id}`);
    const next: StoredJob = {
      ...job,
      progressCurrent: progress.current,
      ...(progress.position === undefined ? {} : { position: progress.position }),
      ...(progress.total === undefined ? {} : { progressTotal: progress.total }),
      summary: {
        created: job.summary.created + progress.summary.created,
        updated: job.summary.updated + progress.summary.updated,
        unchanged: job.summary.unchanged + progress.summary.unchanged,
        failed: job.summary.failed + progress.summary.failed,
      },
      issueCount: job.issueCount + progress.issues.length,
      issues: [...job.issues, ...progress.issues].slice(0, ISSUES_KEPT),
      updatedAt: now,
    };
    this.rows.set(id, next);
    return Promise.resolve(next);
  }

  issues(id: Uuid): Promise<readonly RowIssue[]> {
    return Promise.resolve(this.rows.get(id)?.issues ?? []);
  }

  lockClaims(): Promise<void> {
    this.claimLocks += 1;
    return Promise.resolve();
  }

  runningCount(): Promise<number> {
    return Promise.resolve(
      [...this.rows.values()].filter(({ status }) => status === 'running').length,
    );
  }

  createdBefore(before: Date, limit: number): Promise<readonly BulkJobRecord[]> {
    return Promise.resolve(
      [...this.rows.values()]
        .filter(({ createdAt }) => createdAt < before)
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .slice(0, limit),
    );
  }

  queuedSince(before: Date): Promise<readonly BulkJobRecord[]> {
    return Promise.resolve(
      [...this.rows.values()].filter(
        ({ status, updatedAt }) => status === 'queued' && updatedAt < before,
      ),
    );
  }

  stalledSince(before: Date): Promise<readonly BulkJobRecord[]> {
    return Promise.resolve(
      [...this.rows.values()].filter(
        ({ status, updatedAt }) => status === 'running' && updatedAt < before,
      ),
    );
  }

  removeAll(ids: readonly Uuid[]): Promise<void> {
    for (const id of ids) this.rows.delete(id);
    return Promise.resolve();
  }
}

class InMemoryFiles {
  objects = new Map<string, Uint8Array>();
  aborted: string[] = [];
  /** The size of each chunk a file is read in: small, so that records span chunks. */
  chunk = 7;

  put(key: string, text: string | Uint8Array): void {
    this.objects.set(key, typeof text === 'string' ? new TextEncoder().encode(text) : text);
  }

  text(key: string): string | undefined {
    const bytes = this.objects.get(key);
    return bytes === undefined
      ? undefined
      : new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
  }

  uploadTarget(key: string, byteSize: number) {
    return Promise.resolve({
      url: `https://files.test/${key}?length=${String(byteSize)}`,
      headers: { 'Content-Type': 'text/csv' },
    });
  }

  downloadUrl(key: string, filename: string): Promise<string> {
    return Promise.resolve(`https://files.test/${key}?as=${filename}`);
  }

  open(key: string) {
    const stored = this.objects.get(key);
    if (stored === undefined) return Promise.resolve(null);
    const bytes: Uint8Array = stored;
    const size = this.chunk;
    async function* body(): AsyncGenerator<Uint8Array> {
      for (let start = 0; start < bytes.length; start += size) {
        await Promise.resolve();
        yield bytes.slice(start, start + size);
      }
    }
    return Promise.resolve({ byteSize: bytes.length, body: body() });
  }

  writer(key: string): FileWriter {
    const parts: Uint8Array[] = [];
    return {
      write: (bytes) => {
        parts.push(bytes);
        return Promise.resolve();
      },
      finish: () => {
        this.objects.set(key, Buffer.concat(parts));
        return Promise.resolve();
      },
      abort: () => {
        this.aborted.push(key);
        return Promise.resolve();
      },
    };
  }

  remove(keys: readonly string[]): Promise<void> {
    for (const key of keys) this.objects.delete(key);
    return Promise.resolve();
  }
}

interface FakeProduct extends ProductImport {
  readonly id: Uuid;
  readonly createdAt: Date;
}

/** The state a unit of work can change, copied before each step. */
interface State {
  products: Map<string, FakeProduct>;
  images: Map<string, Uuid>;
  levels: Map<string, number>;
  /** By email. */
  customers: Map<string, ExportedCustomer>;
}

function copy(state: State): State {
  return {
    products: new Map(state.products),
    images: new Map(state.images),
    levels: new Map(state.levels),
    customers: new Map(state.customers),
  };
}

/** A product with the defaults of what it leaves out, as the catalog would store it. */
function normal(product: ProductImport) {
  return {
    title: product.title ?? '',
    descriptionHtml: product.descriptionHtml ?? '',
    status: product.status ?? 'draft',
    vendor: product.vendor ?? null,
    productType: product.productType ?? null,
    tags: product.tags ?? [],
    seoTitle: product.seoTitle ?? null,
    seoDescription: product.seoDescription ?? null,
    options: product.options ?? [],
    mediaIds: product.mediaIds ?? [],
    variants: (product.variants ?? []).map((variant) => ({
      optionValues: variant.optionValues ?? [],
      sku: variant.sku ?? null,
      barcode: variant.barcode ?? null,
      priceAmount: variant.priceAmount ?? 0,
      compareAtAmount: variant.compareAtAmount ?? null,
      costAmount: variant.costAmount ?? null,
      taxable: variant.taxable ?? true,
      requiresShipping: variant.requiresShipping ?? true,
      weightGrams: variant.weightGrams ?? null,
      inventoryTracked: variant.inventoryTracked ?? true,
      inventoryPolicy: variant.inventoryPolicy ?? 'deny',
      lowStockThreshold: variant.lowStockThreshold ?? null,
      mediaId: variant.mediaId ?? null,
    })),
  };
}

function storedCustomer(row: CustomerImport, id: Uuid, now: Date): ExportedCustomer {
  return {
    customer: {
      id,
      email: row.email,
      phone: '',
      firstName: row.firstName ?? '',
      lastName: '',
      locale: null,
      state: 'guest',
      consent: row.consent ?? { accepted: false, changedAt: null, source: null },
      tags: [],
      note: '',
      ordersCount: 0,
      totalSpentAmount: 0,
      lastOrderAt: null,
      version: 1,
      createdAt: now,
      updatedAt: now,
    },
    address: null,
  };
}

export const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

interface Variant {
  readonly id: Uuid;
  readonly sku: string | null;
  readonly title: string;
  readonly productTitle: string;
  readonly tracked: boolean;
}

export interface BulkTestbed {
  readonly deps: BulkDependencies;
  readonly clock: ManualClock;
  readonly jobs: InMemoryJobs;
  readonly files: InMemoryFiles;
  state: State;
  readonly ran: Uuid[];
  readonly deferred: Uuid[];
  /** What each address answers: an image's bytes, or why it is refused. */
  readonly web: Map<string, Uint8Array | string>;
  readonly fetched: string[];
  /** The newest first. */
  readonly orders: ExportedOrder[];
  readonly audit: AuditView[];
  readonly locations: BulkLocation[];
  readonly variants: Variant[];
  /** The rows of each table in the archive, by the table's name. */
  readonly tables: Map<string, readonly Readonly<Record<string, unknown>>[]>;
  /** The library's files, in the order of their identifiers. */
  readonly library: MediaFile[];
  /** Of images that were imported with one. */
  readonly altTexts: Map<Uuid, string>;
  readonly inStore: InStore;
  /** A ready image of the library. */
  addImage(bytes: Uint8Array): Uuid;
  productOf(handle: string): FakeProduct | undefined;
}

export function bulkTestbed(): BulkTestbed {
  const clock = manualClock(new Date('2026-12-10T10:00:00.000Z'));
  const ids = createUuidV7Generator();
  const jobs = new InMemoryJobs();
  const files = new InMemoryFiles();
  const ran: Uuid[] = [];
  const deferred: Uuid[] = [];
  const web = new Map<string, Uint8Array | string>();
  const fetched: string[] = [];
  const locations: BulkLocation[] = [];
  const variants: Variant[] = [];
  const checksum = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

  const bed: BulkTestbed = {
    clock,
    jobs,
    files,
    state: { products: new Map(), images: new Map(), levels: new Map(), customers: new Map() },
    ran,
    deferred,
    web,
    fetched,
    orders: [],
    audit: [],
    locations,
    variants,
    tables: new Map(),
    library: [],
    altTexts: new Map(),
    inStore: async (fn) => {
      const saved = copy(bed.state);
      const savedJobs = new Map(jobs.rows);
      try {
        return await fn();
      } catch (error) {
        bed.state = saved;
        jobs.rows = savedJobs;
        throw error;
      }
    },
    addImage: (bytes) => {
      const id = ids.next();
      bed.state.images.set(checksum(bytes), id);
      return id;
    },
    productOf: (handle) => bed.state.products.get(handle),
    deps: {
      clock,
      ids,
      jobs: () => jobs,
      files,
      queue: {
        run: (jobId) => {
          ran.push(jobId);
          return Promise.resolve();
        },
        runLater: (_storeId, jobId) => {
          deferred.push(jobId);
          return Promise.resolve();
        },
      },
      fetcher: {
        fetch: (url) => {
          fetched.push(url);
          const answer = web.get(url);
          if (answer === undefined) return Promise.resolve(err('status'));
          return Promise.resolve(typeof answer === 'string' ? err(answer) : ok(answer));
        },
      },
      audit: {
        page: (_filter, after, limit) => {
          const start = after === null ? 0 : bed.audit.findIndex(({ id }) => id === after.id) + 1;
          return Promise.resolve(bed.audit.slice(start, start + limit));
        },
      },
      orders: {
        exportPage: (_filters, after, limit) => {
          const start =
            after === null ? 0 : bed.orders.findIndex(({ order }) => order.id === after.id) + 1;
          return Promise.resolve(bed.orders.slice(start, start + limit));
        },
      },
      customers: {
        importCustomer: (row) => {
          if (row.address?.city === '') {
            return Promise.resolve({
              ok: false,
              error: validationError([
                { path: 'city', code: 'required', message: 'The city is required.' },
              ]),
            });
          }
          if (row.firstName === 'Broken') {
            return Promise.resolve({ ok: false, error: appError('conflict', 'Not now.') });
          }
          const known = bed.state.customers.get(row.email);
          const next = storedCustomer(row, known?.customer.id ?? ids.next(), clock.now());
          bed.state.customers.set(row.email, next);
          if (known === undefined) return Promise.resolve(ok('created' as const));
          const isSame = known.customer.firstName === next.customer.firstName;
          return Promise.resolve(ok(isSame ? ('unchanged' as const) : ('updated' as const)));
        },
        exportPage: ({ marketing }, after, limit) => {
          const all = [...bed.state.customers.values()]
            .filter(({ customer }) => marketing === null || customer.consent.accepted)
            .sort((a, b) => a.customer.id.localeCompare(b.customer.id));
          const start =
            after === null ? 0 : all.findIndex(({ customer }) => customer.id === after.id) + 1;
          return Promise.resolve(all.slice(start, start + limit));
        },
      },
      catalog: {
        importProduct: (
          _storeId,
          product,
        ): ReturnType<BulkDependencies['catalog']['importProduct']> => {
          const current = bed.state.products.get(product.handle);
          if (current === undefined && (product.title ?? '') === '') {
            return Promise.resolve({
              ok: false,
              error: validationError([
                { path: 'title', code: 'required', message: 'A new product needs a title.' },
              ]),
            });
          }
          if (product.title === 'Over the limit') {
            return Promise.resolve({
              ok: false,
              error: appError('plan_limit_exceeded', 'The plan allows no more products.'),
            });
          }
          const next: FakeProduct = {
            ...current,
            ...product,
            id: current?.id ?? ids.next(),
            createdAt: current?.createdAt ?? clock.now(),
          };
          let kind: ImportOutcome['kind'] = 'created';
          if (current !== undefined) {
            kind =
              JSON.stringify(normal(current)) === JSON.stringify(normal(next))
                ? 'unchanged'
                : 'updated';
          }
          bed.state.products.set(product.handle, next);
          const listed = normal(next).variants.map((variant) => ({
            id: ids.next(),
            sku: variant.sku,
            title: variant.optionValues.join(' / '),
            productTitle: next.title ?? '',
            tracked: variant.inventoryTracked,
          }));
          variants.push(...listed);
          return Promise.resolve(
            ok({ kind, productId: next.id, variantIds: listed.map(({ id }) => id) }),
          );
        },
        exportPage: ({ ids: only, status }, after, limit) => {
          const chosen = [...bed.state.products.values()].filter(
            (product) =>
              (only === undefined || only.includes(product.id)) &&
              (status === null || product.status === status),
          );
          const all = chosen.sort(
            (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id),
          );
          const key = (at: Date, id: Uuid) => `${at.toISOString()}|${id}`;
          const rest = all.filter(
            ({ createdAt, id }) =>
              after === null || key(createdAt, id) > key(after.value, after.id),
          );
          return Promise.resolve(
            rest.slice(0, limit).map((product): ExportedProduct => ({
              id: product.id,
              handle: product.handle,
              title: product.title ?? '',
              descriptionHtml: product.descriptionHtml ?? '',
              status: product.status ?? 'draft',
              vendor: product.vendor ?? null,
              productType: product.productType ?? null,
              tags: product.tags ?? [],
              seoTitle: product.seoTitle ?? null,
              seoDescription: product.seoDescription ?? null,
              templateSuffix: null,
              publishedAt: null,
              publishAt: null,
              version: 1,
              createdAt: product.createdAt,
              updatedAt: product.createdAt,
              featuredMediaId: product.mediaIds?.[0] ?? null,
              options: product.options ?? [],
              images: (product.mediaIds ?? []).map((id) => ({
                id,
                alt: null,
                url: `https://img.test/${id}`,
              })),
              variants: (product.variants ?? []).map((variant, index) => ({
                id: ids.next(),
                title: (variant.optionValues ?? []).join(' / ') || 'Default',
                position: index + 1,
                optionValues: variant.optionValues ?? [],
                sku: variant.sku ?? null,
                barcode: variant.barcode ?? null,
                priceAmount: variant.priceAmount ?? 0,
                compareAtAmount: variant.compareAtAmount ?? null,
                costAmount: variant.costAmount ?? null,
                taxable: variant.taxable ?? true,
                requiresShipping: variant.requiresShipping ?? true,
                weightGrams: variant.weightGrams ?? null,
                inventoryTracked: variant.inventoryTracked ?? true,
                inventoryPolicy: variant.inventoryPolicy ?? 'deny',
                lowStockThreshold: variant.lowStockThreshold ?? null,
                mediaId: variant.mediaId ?? null,
              })),
            })),
          );
        },
      },
      media: {
        filesPage: (after, limit) => {
          const start = after === null ? 0 : bed.library.findIndex(({ id }) => id === after) + 1;
          const page = bed.library.slice(start, start + limit);
          return Promise.resolve({
            files: page,
            last: page.length < limit ? null : (page.at(-1)?.id ?? null),
          });
        },
        checkImage: (bytes) => (bytes[0] === 0x89 ? ok(undefined) : err('unsupported_type')),
        findByContent: (bytes) => Promise.resolve(bed.state.images.get(checksum(bytes)) ?? null),
        readyImages: (wanted) =>
          Promise.resolve(
            new Set(wanted.filter((id) => [...bed.state.images.values()].includes(id))),
          ),
        importImage: async (_storeId, file, inStore) => {
          if (file.bytes[0] !== 0x89) return err('unsupported_type');
          const key = checksum(file.bytes);
          const existing = bed.state.images.get(key);
          if (existing !== undefined) return ok({ id: existing, reused: true });
          const id = ids.next();
          await inStore(() => {
            if (typeof file.alt === 'string') bed.altTexts.set(id, file.alt);
            bed.state.images.set(key, id);
            return Promise.resolve();
          });
          return ok({ id, reused: false });
        },
      },
      inventory: {
        locations: () => Promise.resolve(locations),
        variantsBySku: (skus) =>
          Promise.resolve(
            new Map(
              skus.map((sku) => [
                sku,
                variants.filter((variant) => variant.sku === sku).map(({ id }) => id),
              ]),
            ),
          ),
        liveVariants: (wanted) =>
          Promise.resolve(
            new Set(wanted.filter((id) => variants.some((variant) => variant.id === id))),
          ),
        setOnHand: (locationId, variantId, onHand) => {
          const variant = variants.find(({ id }) => id === variantId);
          if (variant?.tracked !== true)
            return Promise.resolve(err('Inventory is not tracked for this variant.'));
          const key = `${locationId}|${variantId}`;
          const before = bed.state.levels.get(key) ?? 0;
          bed.state.levels.set(key, onHand);
          return Promise.resolve(ok(before === onHand ? 'unchanged' : 'changed'));
        },
        levels: (locationId, after, limit) => {
          const all = variants
            .filter(({ tracked }) => tracked)
            .sort((a, b) => a.id.localeCompare(b.id))
            .filter(({ id }) => after === null || id > after);
          const page = all.slice(0, limit);
          return Promise.resolve({
            levels: page.map((variant): BulkLevel => {
              const onHand = bed.state.levels.get(`${locationId}|${variant.id}`) ?? 0;
              return {
                variantId: variant.id,
                productTitle: variant.productTitle,
                variantTitle: variant.title,
                sku: variant.sku,
                onHand,
                committed: 0,
                available: onHand,
              };
            }),
            last: all.length > limit ? (page.at(-1)?.id ?? null) : null,
          });
        },
      },
      currency: { exponentOf: () => Promise.resolve(2), of: () => Promise.resolve('EUR') },
      archive: {
        tables: {
          get names() {
            return [...bed.tables.keys()];
          },
          page: (name, after, limit) => {
            const rows = bed.tables.get(name) ?? [];
            const start = after === null ? 0 : rows.findIndex(({ id }) => id === after) + 1;
            const page = rows.slice(start, start + limit);
            return Promise.resolve({
              rows: page.map((row) => JSON.stringify(row)),
              last: page.length < limit ? null : ((page.at(-1)?.id ?? null) as Uuid | null),
            });
          },
        },
      },
    },
  };
  return bed;
}
