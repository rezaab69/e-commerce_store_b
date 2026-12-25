// The product feeds of a store (MKT-002; P6.5.4): the merchant turns a channel on, the worker writes
// the file of everything shoppers can buy, again every six hours, and the storefront leads the
// channel to it. A feed that could not be made leaves the one before in place.
import { type Clock, encodeTypeId, ID_PREFIXES, type IdGenerator, type Uuid } from '@sb/core';

import {
  FEED_END,
  type FeedChannel,
  feedItem,
  type FeedShop,
  feedStart,
} from '../domain/product-feed.ts';
import { formerPrice } from '../domain/shown-price.ts';

export interface FeedRecord {
  readonly channel: FeedChannel;
  readonly isEnabled: boolean;
  readonly fileKey: string | null;
  readonly generatedAt: Date | null;
  readonly itemsCount: number;
  readonly skippedCount: number;
  readonly failedAt: Date | null;
}

/** A product shoppers can see, as the feed needs it. */
export interface FedProduct {
  readonly id: Uuid;
  readonly handle: string;
  readonly title: string;
  readonly descriptionHtml: string;
  readonly vendor: string | null;
  readonly productType: string | null;
  readonly mediaIds: readonly Uuid[];
  readonly variants: readonly {
    readonly id: Uuid;
    readonly title: string;
    readonly sku: string | null;
    readonly barcode: string | null;
    readonly weightGrams: number | null;
    readonly priceAmount: number;
    readonly compareAtAmount: number | null;
    readonly mediaId: Uuid | null;
    readonly optionValues: readonly string[];
  }[];
}

/** The feeds of the store of the open unit of work. */
export interface FeedRepository {
  list(): Promise<readonly FeedRecord[]>;
  enable(channel: FeedChannel, isEnabled: boolean, now: Date): Promise<FeedRecord>;
  /** Writes what was made; false when the feed was turned off meanwhile. */
  made(
    channel: FeedChannel,
    file: Pick<FeedRecord, 'itemsCount' | 'skippedCount'> & { readonly fileKey: string },
    now: Date,
  ): Promise<boolean>;
  failed(channel: FeedChannel, now: Date): Promise<void>;
}

interface FeedFiles {
  writer(key: string): {
    write(bytes: Uint8Array): Promise<void>;
    finish(): Promise<void>;
    abort(): Promise<void>;
  };
  remove(keys: readonly string[]): Promise<void>;
  /** An address the file can be read at for a few minutes. */
  readUrl(key: string): Promise<string>;
}

const FEED_CHANNELS: readonly FeedChannel[] = ['google', 'meta'];

interface FeedDependencies {
  readonly clock: Clock;
  readonly feeds: () => FeedRepository;
  readonly files: Pick<FeedFiles, 'readUrl'>;
  /** Makes the store's feeds soon, once the unit has committed. */
  readonly request: () => Promise<void>;
}

const OFF = {
  isEnabled: false,
  fileKey: null,
  generatedAt: null,
  itemsCount: 0,
  skippedCount: 0,
  failedAt: null,
};

/** The merchant's side and the channel's, in the open unit of work of the store. */
export class ProductFeeds {
  readonly #deps: FeedDependencies;

  constructor(deps: FeedDependencies) {
    this.#deps = deps;
  }

  /** One for each channel, made or not. */
  async list(): Promise<readonly FeedRecord[]> {
    const known = await this.#deps.feeds().list();
    return FEED_CHANNELS.map(
      (channel) => known.find((feed) => feed.channel === channel) ?? { channel, ...OFF },
    );
  }

  async enable(channel: FeedChannel, isEnabled: boolean): Promise<FeedRecord> {
    const { clock, feeds, request } = this.#deps;
    const feed = await feeds().enable(channel, isEnabled, clock.now());
    if (isEnabled) await request();
    return feed;
  }

  /** The key of the file of a feed that is on; `null` for one that is off or was never made. */
  async file(
    channel: FeedChannel,
  ): Promise<{ readonly fileKey: string; readonly generatedAt: Date } | null> {
    const feed = (await this.#deps.feeds().list()).find((each) => each.channel === channel);
    if (feed?.isEnabled !== true || feed.fileKey === null || feed.generatedAt === null) return null;
    return { fileKey: feed.fileKey, generatedAt: feed.generatedAt };
  }

  /** Outside a unit of work: it asks the object storage. */
  readUrl(fileKey: string): Promise<string> {
    return this.#deps.files.readUrl(fileKey);
  }
}

/** Products read in one unit of work. */
const PAGE = 100;
/** A feed is made again when it is as old as this. */
export const FEED_MAX_AGE_MS = 6 * 60 * 60 * 1_000;
/** The hourly job may come a little early. */
const SLACK_MS = 10 * 60 * 1_000;

type InStore = <T>(fn: () => Promise<T>) => Promise<T>;

export interface MakingDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly feeds: () => FeedRepository;
  readonly files: FeedFiles;
  readonly shop: (storeId: Uuid) => Promise<FeedShop | null>;
  readonly products: (after: Uuid | null, limit: number) => Promise<readonly FedProduct[]>;
  readonly forSale: (variantIds: readonly Uuid[]) => Promise<ReadonlyMap<Uuid, boolean>>;
  /** The addresses of images, those that can be shown. */
  readonly images: (ids: readonly Uuid[]) => Promise<ReadonlyMap<Uuid, string>>;
  readonly onFailure: (error: unknown, channel: FeedChannel) => void;
}

interface FeedPage {
  /** `null` for a variant that is left out. */
  readonly items: readonly (string | null)[];
  /** The last product, when there may be another page. */
  readonly last: Uuid | null;
}

/** The worker's side: writes the files, a page of products in each unit of work. */
export class MakeProductFeeds {
  readonly #deps: MakingDependencies;

  constructor(deps: MakingDependencies) {
    this.#deps = deps;
  }

  /** Makes the feeds that are on and due; with `all`, those made lately too. */
  async execute(
    storeId: Uuid,
    inStore: InStore,
    { all }: { readonly all: boolean },
  ): Promise<{ readonly made: number }> {
    const { clock, feeds, onFailure } = this.#deps;
    const due = clock.now().getTime() - FEED_MAX_AGE_MS + SLACK_MS;
    const wanted = (await inStore(() => feeds().list())).filter(
      ({ isEnabled, generatedAt }) =>
        isEnabled && (all || generatedAt === null || generatedAt.getTime() <= due),
    );
    if (wanted.length === 0) return { made: 0 };
    const shop = await this.#deps.shop(storeId);
    if (shop === null) return { made: 0 };
    let made = 0;
    for (const feed of wanted) {
      try {
        if (await this.#make(storeId, feed, shop, inStore)) made += 1;
      } catch (error) {
        onFailure(error, feed.channel);
        await inStore(() => feeds().failed(feed.channel, clock.now()));
      }
    }
    return { made };
  }

  async #make(
    storeId: Uuid,
    { channel, fileKey: before }: FeedRecord,
    shop: FeedShop,
    inStore: InStore,
  ): Promise<boolean> {
    const { clock, feeds, files, ids } = this.#deps;
    const fileKey = `stores/${storeId}/feeds/${channel}-${ids.next()}.xml`;
    const file = files.writer(fileKey);
    const encoder = new TextEncoder();
    let itemsCount = 0;
    let skippedCount = 0;
    try {
      await file.write(encoder.encode(feedStart(shop)));
      let after: Uuid | null = null;
      do {
        const position: Uuid | null = after;
        const page: FeedPage = await inStore(() => this.#page(position, shop, channel));
        for (const item of page.items) {
          if (item === null) skippedCount += 1;
          else itemsCount += 1;
        }
        const text = page.items.filter((item) => item !== null).join('');
        if (text !== '') await file.write(encoder.encode(text));
        after = page.last;
      } while (after !== null);
      await file.write(encoder.encode(FEED_END));
      await file.finish();
    } catch (error) {
      await file.abort();
      throw error;
    }
    const isKept = await inStore(() =>
      feeds().made(channel, { fileKey, itemsCount, skippedCount }, clock.now()),
    );
    const old = isKept ? before : fileKey;
    if (old !== null) await files.remove([old]);
    return isKept;
  }

  async #page(after: Uuid | null, shop: FeedShop, channel: FeedChannel): Promise<FeedPage> {
    const products = await this.#deps.products(after, PAGE);
    const variants = products.flatMap((product) => product.variants);
    const forSale = await this.#deps.forSale(variants.map(({ id }) => id));
    const images = await this.#deps.images([
      ...new Set([
        ...products.flatMap(({ mediaIds }) => mediaIds),
        ...variants.flatMap(({ mediaId }) => mediaId ?? []),
      ]),
    ]);
    return {
      items: products.flatMap((product) =>
        product.variants.map((variant) =>
          feedItem(
            {
              id: encodeTypeId(ID_PREFIXES.variant, variant.id),
              groupId: encodeTypeId(ID_PREFIXES.product, product.id),
              title: product.title,
              variantTitle: variant.title,
              hasVariants: variant.optionValues.length > 0,
              descriptionHtml: product.descriptionHtml,
              handle: product.handle,
              // The variant's own first.
              images: [
                ...new Set([
                  ...(variant.mediaId === null ? [] : [variant.mediaId]),
                  ...product.mediaIds,
                ]),
              ].flatMap((id) => images.get(id) ?? []),
              available: forSale.get(variant.id) === true,
              priceAmount: variant.priceAmount,
              formerAmount: formerPrice(variant),
              vendor: product.vendor,
              productType: product.productType,
              sku: variant.sku,
              barcode: variant.barcode,
              weightGrams: variant.weightGrams,
            },
            shop,
            channel,
          ),
        ),
      ),
      last: products.length < PAGE ? null : (products.at(-1)?.id ?? null),
    };
  }
}
