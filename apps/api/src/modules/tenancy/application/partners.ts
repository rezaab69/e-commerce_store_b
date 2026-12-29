// Partners (P8.3.4; ADR-027): an organization that makes apps or themes for others has a profile,
// which merchants see before they let something of it into their store. Having one also opens
// development stores.
import { type AppError, appError, err, notFoundError, ok, type Result, type Uuid } from '@sb/core';

import { canManage, forbidden, ORGANIZATION_NOT_FOUND } from './organizations.ts';
import type { PartnerProfile, PartnerRecord, TenancyDependencies } from './ports.ts';

const NOT_A_PARTNER = notFoundError('Partner profile');

const EMAIL_NOT_VERIFIED = appError('forbidden', 'Verify your email address first.', {
  meta: { reason: 'email_not_verified' },
});

/** Who an organization is to merchants: its partner profile, or its own name. */
export interface Developer {
  readonly name: string;
  readonly websiteUrl: string | null;
  readonly isPartner: boolean;
}

export class Partners {
  readonly #deps: Pick<TenancyDependencies, 'store' | 'clock'>;

  constructor(deps: Pick<TenancyDependencies, 'store' | 'clock'>) {
    this.#deps = deps;
  }

  get(userId: Uuid, organizationId: Uuid): Promise<Result<PartnerRecord, AppError>> {
    return this.#deps.store.transaction(async ({ members, partners }) => {
      const role = await members.roleOf(organizationId, userId);
      if (role === null) return err(ORGANIZATION_NOT_FOUND);
      if (!canManage(role)) return err(forbidden('see the partner profile'));
      const partner = await partners.find(organizationId);
      return partner === null ? err(NOT_A_PARTNER) : ok(partner);
    });
  }

  update(
    user: { readonly userId: Uuid; readonly emailVerified: boolean },
    organizationId: Uuid,
    profile: PartnerProfile,
  ): Promise<Result<PartnerRecord, AppError>> {
    const { userId } = user;
    const now = this.#deps.clock.now();
    return this.#deps.store.transaction(async ({ members, partners, audit }) => {
      const role = await members.roleOf(organizationId, userId);
      if (role === null) return err(ORGANIZATION_NOT_FOUND);
      if (!canManage(role)) return err(forbidden('change the partner profile'));
      if (!user.emailVerified) return err(EMAIL_NOT_VERIFIED);
      const partner = await partners.save(organizationId, profile, now);
      await audit.record({
        action: 'partner.updated',
        userId,
        organizationId,
        storeId: null,
        resourceId: organizationId,
        summary: { name: profile.name },
        occurredAt: now,
      });
      return ok(partner);
    });
  }

  /** What merchants are told of the organizations; one that is gone is left out. */
  developers(organizationIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, Developer>> {
    return this.#deps.store.transaction(async ({ organizations, partners }) => {
      const found = new Map<Uuid, Developer>();
      for (const id of new Set(organizationIds)) {
        const partner = await partners.find(id);
        const organization = partner === null ? await organizations.find(id) : null;
        const name = partner?.name ?? organization?.name;
        if (name === undefined) continue;
        found.set(id, {
          name,
          websiteUrl: partner?.websiteUrl ?? null,
          isPartner: partner !== null,
        });
      }
      return found;
    });
  }
}
