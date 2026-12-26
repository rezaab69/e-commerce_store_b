// Where the shopper of a cart came from (MKT-001; P6.5.3), which the analytics module learns from the
// visits and the order takes along. In the open unit of work of a store.
import type { Uuid } from '@sb/core';
import { carts } from '@sb/db';
import { and, eq, isNull, or, sql } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { CartAttribution } from '../application/ports.ts';

const DIRECT = 'direct';

class Attributions extends TenantRepository {
  async note(cartId: Uuid, attribution: CartAttribution): Promise<void> {
    const isUnknown = or(
      isNull(carts.attribution),
      sql`${carts.attribution} ->> 'source' = ${DIRECT}`,
    );
    await this.tx
      .update(carts)
      .set({ attribution })
      .where(
        and(
          this.ofStore(carts.storeId),
          eq(carts.id, cartId),
          eq(carts.status, 'active'),
          attribution.source === DIRECT ? isUnknown : undefined,
        ),
      );
  }
}

export class CartAttributions {
  readonly #units: Pick<UnitOfWork, 'scope'>;

  constructor(units: Pick<UnitOfWork, 'scope'>) {
    this.#units = units;
  }

  /**
   * The last visit with a source counts: one that came by typing the address takes nothing from an
   * earlier one that came by a campaign.
   */
  note(cartId: Uuid, attribution: CartAttribution): Promise<void> {
    return new Attributions(this.#units.scope).note(cartId, attribution);
  }
}
