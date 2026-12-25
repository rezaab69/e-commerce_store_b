// The product feeds of a store (`tenant.product_feeds`), in the open unit of work.
import { productFeeds } from '@sb/db';
import { and, eq } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { FeedRecord, FeedRepository } from '../application/product-feeds.ts';
import type { FeedChannel } from '../domain/product-feed.ts';

const COLUMNS = {
  channel: productFeeds.channel,
  isEnabled: productFeeds.isEnabled,
  fileKey: productFeeds.fileKey,
  generatedAt: productFeeds.generatedAt,
  itemsCount: productFeeds.itemsCount,
  skippedCount: productFeeds.skippedCount,
  failedAt: productFeeds.failedAt,
};

class PostgresProductFeeds extends TenantRepository implements FeedRepository {
  list(): Promise<readonly FeedRecord[]> {
    return this.tx.select(COLUMNS).from(productFeeds).where(this.ofStore(productFeeds.storeId));
  }

  async enable(channel: FeedChannel, isEnabled: boolean, now: Date): Promise<FeedRecord> {
    const [row] = await this.tx
      .insert(productFeeds)
      .values({ storeId: this.storeId, channel, isEnabled, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({
        target: [productFeeds.storeId, productFeeds.channel],
        set: { isEnabled, updatedAt: now },
      })
      .returning(COLUMNS);
    if (row === undefined) throw new Error('A feed was neither made nor changed');
    return row;
  }

  async made(
    channel: FeedChannel,
    file: Parameters<FeedRepository['made']>[1],
    now: Date,
  ): Promise<boolean> {
    const rows = await this.tx
      .update(productFeeds)
      .set({ ...file, generatedAt: now, failedAt: null, updatedAt: now })
      .where(and(this.#of(channel), eq(productFeeds.isEnabled, true)))
      .returning({ channel: productFeeds.channel });
    return rows.length > 0;
  }

  async failed(channel: FeedChannel, now: Date): Promise<void> {
    await this.tx
      .update(productFeeds)
      .set({ failedAt: now, updatedAt: now })
      .where(this.#of(channel));
  }

  #of(channel: FeedChannel) {
    return and(this.ofStore(productFeeds.storeId), eq(productFeeds.channel, channel));
  }
}

export function productFeedsOf(units: Pick<UnitOfWork, 'scope'>): () => FeedRepository {
  return () => new PostgresProductFeeds(units.scope);
}
