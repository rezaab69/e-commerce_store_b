// Platform operators install the default theme in stores created before themes existed (P3.2.3):
// one store, or every store. The request is audited first; then each store is done in its own
// transaction, which also records the store's audit entry when it installs the theme; a store with a published theme already is left as it is. The theme catalog is
// synced first, as the API does when it starts. Free of decorated classes: the CLI runs under
// Node's type stripping, which cannot load the decorated `UnitOfWork`.
import { type Clock, createUuidV7Generator, invariant, type Uuid } from '@sb/core';
import { type RuntimeDatabase, stores, withStore } from '@sb/db';
import { asc, eq, gt } from 'drizzle-orm';

import { provisionDefaultTheme } from '../modules/themes/application/themes.ts';
import { themeRepositoryOf } from '../modules/themes/infrastructure/postgres-theme-repository.ts';
import { PostgresThemeCatalog } from '../modules/themes/infrastructure/theme-catalog.ts';
import { recordPlatformAudit } from '../runtime/audit/audit-log.ts';
import { asControlTransaction } from '../runtime/database/control-transaction.ts';
import { createTenantScope } from '../runtime/database/tenant-repository.ts';
import type { StoreContext } from '../runtime/tenant/store-context.ts';

/** Stores read per query of `--all`. */
const PAGE = 500;

export interface ThemeBackfillResult {
  /** Stores looked at. */
  readonly stores: number;
  /** Stores that got the default theme. */
  readonly installed: number;
}

export class ThemeBackfill {
  readonly #db: RuntimeDatabase;
  readonly #clock: Clock;
  readonly #catalog: PostgresThemeCatalog;

  constructor(db: RuntimeDatabase, clock: Clock) {
    this.#db = db;
    this.#clock = clock;
    this.#catalog = new PostgresThemeCatalog(db, clock);
  }

  /** Installs the default theme in the store, or in every store with null. */
  async installDefault(request: {
    readonly storeId: Uuid | null;
    readonly operator: string;
  }): Promise<ThemeBackfillResult> {
    await this.#catalog.sync();
    await this.#recordRequest(request.storeId, request.operator);
    if (request.storeId !== null) {
      const installed = await this.#installIn(request.storeId, request.operator);
      return { stores: 1, installed: installed ? 1 : 0 };
    }
    let after: string | null = null;
    let seen = 0;
    let installed = 0;
    for (;;) {
      const page: { id: string }[] = await this.#db
        .select({ id: stores.id })
        .from(stores)
        .where(after === null ? undefined : gt(stores.id, after))
        .orderBy(asc(stores.id))
        .limit(PAGE);
      for (const { id } of page) {
        // Verified boundary: identifiers are the UUIDs the database holds.
        if (await this.#installIn(id as Uuid, request.operator)) installed += 1;
      }
      seen += page.length;
      const last = page.at(-1);
      if (last === undefined || page.length < PAGE) break;
      after = last.id;
    }
    return { stores: seen, installed };
  }

  async #recordRequest(storeId: Uuid | null, operator: string): Promise<void> {
    await this.#db.transaction(async (raw) => {
      const transaction = asControlTransaction(raw);
      let organizationId: Uuid | null = null;
      if (storeId !== null) {
        const [store] = await transaction
          .select({ organizationId: stores.organizationId })
          .from(stores)
          .where(eq(stores.id, storeId));
        invariant(store !== undefined, 'The operator named an existing store');
        organizationId = store.organizationId as Uuid;
      }
      await recordPlatformAudit(transaction, {
        action: 'themes.install_default_requested',
        actor: { type: 'system', id: null },
        resourceType: storeId === null ? 'platform' : 'store',
        resourceId: storeId,
        summary: { scope: storeId === null ? 'all' : 'store', operator },
        occurredAt: this.#clock.now(),
        organizationId,
        storeId,
      });
    });
  }

  #installIn(storeId: Uuid, operator: string): Promise<boolean> {
    return withStore(this.#db, storeId, async (tenant) => {
      const context: StoreContext = {
        storeId,
        actor: { kind: 'system', task: 'themes-install-default' },
      };
      const installed = await provisionDefaultTheme({
        clock: this.#clock,
        ids: createUuidV7Generator({ clock: this.#clock }),
        themes: themeRepositoryOf({ scope: createTenantScope(context, tenant) }),
        catalog: this.#catalog,
      });
      if (!installed) return false;
      const transaction = asControlTransaction(tenant);
      const [store] = await transaction
        .select({ organizationId: stores.organizationId })
        .from(stores)
        .where(eq(stores.id, storeId));
      invariant(store !== undefined, 'The operator named an existing store');
      await recordPlatformAudit(transaction, {
        action: 'themes.default_installed',
        actor: { type: 'system', id: null },
        resourceType: 'store',
        resourceId: storeId,
        summary: { operator },
        occurredAt: this.#clock.now(),
        organizationId: store.organizationId as Uuid,
        storeId,
      });
      return true;
    });
  }
}
