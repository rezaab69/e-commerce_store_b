// The store's preview links (`tenant.preview_links`; data model §8) through a tenant repository of
// the current unit of work, so the store filter and row-level security apply.
import type { Uuid } from '@sb/core';
import { previewLinks } from '@sb/db';
import { and, desc, eq, gt, isNotNull, isNull, lte, or } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { PreviewLinkRecord, PreviewLinkRepository } from '../application/ports.ts';

class PostgresPreviewLinks extends TenantRepository implements PreviewLinkRepository {
  #of(themeId: Uuid) {
    return and(this.ofStore(previewLinks.storeId), eq(previewLinks.themeInstanceId, themeId));
  }

  async valid(themeId: Uuid, now: Date): Promise<PreviewLinkRecord[]> {
    const rows = await this.tx
      .select({
        id: previewLinks.id,
        createdAt: previewLinks.createdAt,
        expiresAt: previewLinks.expiresAt,
      })
      .from(previewLinks)
      .where(
        and(this.#of(themeId), isNull(previewLinks.revokedAt), gt(previewLinks.expiresAt, now)),
      )
      .orderBy(desc(previewLinks.createdAt), desc(previewLinks.id));
    // Verified boundary: identifiers are the UUIDs the database holds.
    return rows as PreviewLinkRecord[];
  }

  async insert({
    id,
    themeId,
    tokenHash,
    createdBy,
    createdAt,
    expiresAt,
  }: Parameters<PreviewLinkRepository['insert']>[0]): Promise<void> {
    await this.tx.insert(previewLinks).values({
      id,
      storeId: this.storeId,
      themeInstanceId: themeId,
      tokenHash,
      createdBy,
      createdAt,
      expiresAt,
    });
  }

  async revoke(themeId: Uuid, id: Uuid, now: Date): Promise<boolean> {
    const revoked = await this.tx
      .update(previewLinks)
      .set({ revokedAt: now })
      .where(
        and(
          this.#of(themeId),
          eq(previewLinks.id, id),
          isNull(previewLinks.revokedAt),
          gt(previewLinks.expiresAt, now),
        ),
      )
      .returning({ id: previewLinks.id });
    return revoked.length > 0;
  }

  async deleteEnded(themeId: Uuid, now: Date): Promise<void> {
    await this.tx
      .delete(previewLinks)
      .where(
        and(
          this.#of(themeId),
          or(isNotNull(previewLinks.revokedAt), lte(previewLinks.expiresAt, now)),
        ),
      );
  }

  async themeOf(tokenHash: string, now: Date): Promise<Uuid | null> {
    const [row] = await this.tx
      .select({ themeId: previewLinks.themeInstanceId })
      .from(previewLinks)
      .where(
        and(
          this.ofStore(previewLinks.storeId),
          eq(previewLinks.tokenHash, tokenHash),
          isNull(previewLinks.revokedAt),
          gt(previewLinks.expiresAt, now),
        ),
      )
      .limit(1);
    // Verified boundary: identifiers are the UUIDs the database holds.
    return row === undefined ? null : (row.themeId as Uuid);
  }
}

export function previewLinksOf(units: Pick<UnitOfWork, 'scope'>): () => PreviewLinkRepository {
  return () => new PostgresPreviewLinks(units.scope);
}
