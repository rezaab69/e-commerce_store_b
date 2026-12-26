// The plan catalog in `platform.plans` (data model §3). The runtime role inserts versions and
// changes who sees them; the database refuses it any other change (migration 0050).
import { Entitlements } from '@sb/contracts';
import { invariant, type Uuid } from '@sb/core';
import { plans, type RuntimeDatabase } from '@sb/db';
import { and, asc, desc, eq, max, ne, sql } from 'drizzle-orm';

import { recordPlatformAudit } from '../../../runtime/audit/audit-log.ts';
import {
  asControlTransaction,
  type ControlTransaction,
} from '../../../runtime/database/control-transaction.ts';
import type {
  PlanCatalogRepository,
  PlanOperator,
  PlanRecord,
  PlanVisibility,
} from '../application/plan-catalog.ts';

const columns = {
  id: plans.id,
  code: plans.code,
  name: plans.name,
  version: plans.version,
  priceMonthlyAmount: plans.priceMonthlyAmount,
  priceAnnualAmount: plans.priceAnnualAmount,
  currencyCode: plans.currencyCode,
  entitlements: plans.entitlements,
  visibility: plans.visibility,
  createdAt: plans.createdAt,
};

type Row = Omit<PlanRecord, 'id' | 'entitlements'> & {
  readonly id: string;
  readonly entitlements: unknown;
};

export function planOf(row: Row): PlanRecord {
  // Verified boundary: the id is the UUID the database generated.
  return { ...row, id: row.id as Uuid, entitlements: Entitlements.parse(row.entitlements) };
}

function audit(
  transaction: ControlTransaction,
  action: string,
  plan: PlanRecord,
  { staffId, operator }: PlanOperator,
  occurredAt: Date,
): Promise<void> {
  return recordPlatformAudit(transaction, {
    action,
    actor: staffId === null ? { type: 'system', id: null } : { type: 'staff', id: staffId },
    resourceType: 'plan',
    resourceId: plan.id,
    summary: {
      code: plan.code,
      version: plan.version,
      visibility: plan.visibility,
      ...(operator === null ? {} : { operator }),
    },
    occurredAt,
    organizationId: null,
    storeId: null,
  });
}

export class PostgresPlanCatalog implements PlanCatalogRepository {
  readonly #db: RuntimeDatabase;

  constructor(db: RuntimeDatabase) {
    this.#db = db;
  }

  async list(): Promise<readonly PlanRecord[]> {
    const rows = await this.#db
      .select(columns)
      .from(plans)
      .orderBy(asc(plans.code), desc(plans.version))
      .limit(500);
    return rows.map(planOf);
  }

  publish(plan: Omit<PlanRecord, 'id' | 'version'>, operator: PlanOperator): Promise<PlanRecord> {
    return this.#db.transaction(async (raw) => {
      const tx = asControlTransaction(raw);
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`plan:${plan.code}`}, 0))`,
      );
      const [newest] = await tx
        .select({ version: max(plans.version) })
        .from(plans)
        .where(eq(plans.code, plan.code));
      await tx
        .update(plans)
        .set({ visibility: 'legacy', updatedAt: plan.createdAt })
        .where(and(eq(plans.code, plan.code), ne(plans.visibility, 'legacy')));
      const [row] = await tx
        .insert(plans)
        .values({
          ...plan,
          version: (newest?.version ?? 0) + 1,
          providerRefs: {},
          updatedAt: plan.createdAt,
        })
        .returning(columns);
      invariant(row !== undefined, 'The plan was not inserted');
      const published = planOf(row);
      await audit(tx, 'plan.published', published, operator, plan.createdAt);
      return published;
    });
  }

  setVisibility(
    id: Uuid,
    visibility: PlanVisibility,
    operator: PlanOperator,
    now: Date,
  ): Promise<PlanRecord | null> {
    return this.#db.transaction(async (raw) => {
      const tx = asControlTransaction(raw);
      const [row] = await tx
        .update(plans)
        .set({ visibility, updatedAt: now })
        .where(eq(plans.id, id))
        .returning(columns);
      if (row === undefined) return null;
      const changed = planOf(row);
      await audit(tx, 'plan.visibility_changed', changed, operator, now);
      return changed;
    });
  }
}
