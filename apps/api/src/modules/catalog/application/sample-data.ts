// Sample products and collections for a new store (P5.9.2; UX §7, J1): something to see in every
// theme and to try the store with, added and removed in one click. They are ordinary products and
// collections the merchant may change; which ones are samples is recorded beside them, so removing
// takes exactly those, whatever they are called by then, and nothing the merchant made.
import {
  type AppError,
  appError,
  type CurrencyCode,
  err,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';
import { MESSAGES, parseAmountInput, SOURCE_LOCALE, SUPPORTED_LOCALES } from '@sb/i18n';

import type { CollectionUseCases } from './collections.ts';
import type { CatalogUseCases } from './products.ts';

type SampleKind = 'product' | 'collection';

export interface SampleRecord {
  readonly kind: SampleKind;
  readonly id: Uuid;
}

/** Which of the store's products and collections are samples, in the open unit of work. */
export interface SampleRecords {
  list(): Promise<readonly SampleRecord[]>;
  add(records: readonly SampleRecord[]): Promise<void>;
  clear(): Promise<void>;
}

export interface SampleCounts {
  readonly products: number;
  readonly collections: number;
}

export interface SampleDataDependencies {
  readonly products: Pick<CatalogUseCases, 'createProduct' | 'getProduct' | 'deleteProduct'>;
  readonly collections: Pick<
    CollectionUseCases,
    'createCollection' | 'getCollection' | 'deleteCollection' | 'setCollectionProducts'
  >;
  readonly records: () => SampleRecords;
}

type SampleProduct = keyof (typeof MESSAGES)['en']['samples']['products'];

/** In whole units of the store's currency: numbers to try with, which the merchant replaces. */
const PRODUCTS: readonly {
  readonly key: SampleProduct;
  readonly price: string;
  readonly compareAt?: string;
  readonly group: 'home' | 'kitchen';
}[] = [
  { key: 'lamp', price: '89', group: 'home' },
  { key: 'blanket', price: '64', compareAt: '79', group: 'home' },
  { key: 'vase', price: '38', group: 'home' },
  { key: 'mug', price: '18', group: 'kitchen' },
  { key: 'board', price: '45', group: 'kitchen' },
  { key: 'jar', price: '24', compareAt: '29', group: 'kitchen' },
];

const GROUPS = ['home', 'kitchen'] as const;

function must<T>(result: Result<T, AppError>): T {
  // Texts and numbers of this file: a refusal is a defect, but for the plan's limit, checked first.
  if (!result.ok) throw new Error(`Sample data was refused: ${result.error.message}`);
  return result.value;
}

interface Versioned {
  readonly id: Uuid;
  readonly version: number;
}

export class SampleData {
  readonly #deps: SampleDataDependencies;

  constructor(dependencies: SampleDataDependencies) {
    this.#deps = dependencies;
  }

  /** How many samples the store still has. */
  async counts(): Promise<SampleCounts> {
    const { products, collections } = await this.#present();
    return { products: products.length, collections: collections.length };
  }

  async add(store: {
    readonly id: Uuid;
    readonly currency: CurrencyCode;
    readonly locale: string;
  }): Promise<Result<SampleCounts, AppError>> {
    const present = await this.#present();
    if (present.products.length + present.collections.length > 0) {
      return err(appError('conflict', 'The store has sample data already.'));
    }
    const records = this.#deps.records();
    // Samples the merchant deleted one by one.
    await records.clear();
    const locale = SUPPORTED_LOCALES.find((known) => known === store.locale) ?? SOURCE_LOCALE;
    const texts = MESSAGES[locale].samples;
    const amount = (units: string) => parseAmountInput(units, store.currency, 'en') ?? 0;
    const made: SampleRecord[] = [];
    const groups: Record<(typeof GROUPS)[number], Uuid[]> = { home: [], kitchen: [] };
    for (const { key, price, compareAt, group } of PRODUCTS) {
      const { title, description } = texts.products[key];
      const created = await this.#deps.products.createProduct.execute(store.id, {
        title,
        descriptionHtml: `<p>${description}</p>`,
        status: 'active',
        vendor: texts.vendor,
        variants: [
          {
            priceAmount: amount(price),
            compareAtAmount: compareAt === undefined ? null : amount(compareAt),
            inventoryTracked: false,
          },
        ],
      });
      // The plan's limit of products: nothing is kept of a set that does not fit.
      if (!created.ok) return created;
      made.push({ kind: 'product', id: created.value.id });
      groups[group].push(created.value.id);
    }
    for (const group of GROUPS) {
      const { title, description } = texts.collections[group];
      const collection = must(
        await this.#deps.collections.createCollection.execute({
          title,
          kind: 'manual',
          descriptionHtml: `<p>${description}</p>`,
          published: true,
        }),
      );
      must(
        await this.#deps.collections.setCollectionProducts.execute(
          collection.id,
          collection.version,
          groups[group],
        ),
      );
      made.push({ kind: 'collection', id: collection.id });
    }
    await records.add(made);
    return ok({ products: PRODUCTS.length, collections: GROUPS.length });
  }

  /** Deletes every sample that is left, changed or not. */
  async remove(): Promise<SampleCounts> {
    const { products, collections } = await this.#present();
    for (const { id, version } of collections) {
      must(await this.#deps.collections.deleteCollection.execute(id, version));
    }
    for (const { id, version } of products) {
      must(await this.#deps.products.deleteProduct.execute(id, version));
    }
    await this.#deps.records().clear();
    return { products: products.length, collections: collections.length };
  }

  async #present(): Promise<{
    readonly products: readonly Versioned[];
    readonly collections: readonly Versioned[];
  }> {
    const products: Versioned[] = [];
    const collections: Versioned[] = [];
    for (const { kind, id } of await this.#deps.records().list()) {
      const found =
        kind === 'product'
          ? await this.#deps.products.getProduct.execute(id)
          : await this.#deps.collections.getCollection.execute(id);
      if (!found.ok) continue;
      (kind === 'product' ? products : collections).push({ id, version: found.value.version });
    }
    return { products, collections };
  }
}
