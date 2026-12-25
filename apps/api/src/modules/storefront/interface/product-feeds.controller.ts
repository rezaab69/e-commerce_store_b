// Product feeds (MKT-002; P6.5.4): turned on and off in the Admin API, and found by the storefront,
// which leads a channel to the file.
import { Controller, Inject } from '@nestjs/common';
import {
  getStorefrontProductFeed,
  listProductFeeds,
  type RouteInput,
  type RouteReplyBody,
  updateProductFeed,
} from '@sb/contracts';
import { invariant, notFoundError, type Uuid } from '@sb/core';

import type { ApiEnv } from '../../../env.ts';
import { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import {
  ContractInput,
  CurrentStore,
  CurrentStorefront,
  Endpoint,
} from '../../../runtime/http/endpoint.ts';
import { AppErrorException } from '../../../runtime/http/problem-filter.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import type { StorefrontCaller } from '../../../runtime/tenant/storefront-context.ts';
import { API_ENV } from '../../../runtime/tokens.ts';
import { DomainDirectory } from '../../domains/index.ts';
import { type FeedRecord, ProductFeeds } from '../application/product-feeds.ts';

type FeedBody = RouteReplyBody<typeof updateProductFeed, 200>;

@Controller()
export class ProductFeedsController {
  readonly #feeds: ProductFeeds;
  readonly #units: Pick<UnitOfWork, 'run'>;
  readonly #domains: Pick<DomainDirectory, 'primaryHostname'>;
  readonly #storefrontUrl: string;

  constructor(
    @Inject(ProductFeeds) feeds: ProductFeeds,
    @Inject(UnitOfWork) units: UnitOfWork,
    @Inject(DomainDirectory) domains: Pick<DomainDirectory, 'primaryHostname'>,
    @Inject(API_ENV) env: ApiEnv,
  ) {
    this.#feeds = feeds;
    this.#units = units;
    this.#domains = domains;
    this.#storefrontUrl = env.STOREFRONT_URL;
  }

  async #bodyOf(storeId: Uuid): Promise<(feed: FeedRecord) => FeedBody> {
    const domain = await this.#domains.primaryHostname(storeId);
    invariant(domain !== null, `Store ${storeId} has no primary domain`);
    const origin = this.#storefrontUrl.replace('{domain}', domain);
    return ({ channel, isEnabled, generatedAt, itemsCount, skippedCount, failedAt }) => ({
      channel,
      enabled: isEnabled,
      url: `${origin}/feeds/${channel}.xml`,
      generatedAt: generatedAt?.toISOString() ?? null,
      items: itemsCount,
      skipped: skippedCount,
      failedAt: failedAt?.toISOString() ?? null,
    });
  }

  @Endpoint(listProductFeeds)
  async list(
    @CurrentStore() { storeId }: StoreContext,
  ): Promise<RouteReplyBody<typeof listProductFeeds, 200>> {
    const body = await this.#bodyOf(storeId);
    return { data: (await this.#feeds.list()).map(body) };
  }

  @Endpoint(updateProductFeed)
  async update(
    @CurrentStore() { storeId }: StoreContext,
    @ContractInput() { params: { channel }, body }: RouteInput<typeof updateProductFeed>,
  ): Promise<FeedBody> {
    const bodyOf = await this.#bodyOf(storeId);
    return bodyOf(await this.#feeds.enable(channel, body.enabled));
  }

  @Endpoint(getStorefrontProductFeed)
  async file(
    @CurrentStorefront() { context }: StorefrontCaller,
    @ContractInput() { params: { channel } }: RouteInput<typeof getStorefrontProductFeed>,
  ): Promise<RouteReplyBody<typeof getStorefrontProductFeed, 200>> {
    const file = await this.#units.run(context, () => this.#feeds.file(channel));
    if (file === null) throw new AppErrorException(notFoundError('Product feed'));
    return {
      url: await this.#feeds.readUrl(file.fileKey),
      generatedAt: file.generatedAt.toISOString(),
    };
  }
}
