// How the console changes something (P7.4.3; security §13): the change and the entry of the
// platform's audit log that says who did it and why commit together, or neither does.
import { Inject, Injectable } from '@nestjs/common';
import {
  type AppError,
  type Clock,
  invariant,
  notFoundError,
  type Result,
  type Uuid,
} from '@sb/core';
import { type RuntimeDatabase, stores } from '@sb/db';
import { eq } from 'drizzle-orm';

import { type AuditSummary, recordPlatformAudit } from '../../runtime/audit/audit-log.ts';
import {
  asControlTransaction,
  type ControlTransaction,
} from '../../runtime/database/control-transaction.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { AppErrorException, orProblem } from '../../runtime/http/problem-filter.ts';
import { staffActor, type StaffContext } from '../../runtime/tenant/staff-context.ts';
import { CLOCK, DATABASE } from '../../runtime/tokens.ts';

export interface ConsoleEntry {
  readonly action: string;
  readonly resourceId: Uuid | null;
  /** `reason` is for the platform's people alone: a merchant who sees the entry reads the rest. */
  readonly summary?: AuditSummary;
  /** Whose audit log shows it as well: a merchant reads what was changed of theirs. */
  readonly organizationId?: Uuid;
  readonly storeId?: Uuid;
}

@Injectable()
export class ConsoleChanges {
  readonly #db: RuntimeDatabase;
  readonly #units: UnitOfWork;
  readonly #clock: Clock;

  constructor(
    @Inject(DATABASE) db: RuntimeDatabase,
    @Inject(UnitOfWork) units: UnitOfWork,
    @Inject(CLOCK) clock: Clock,
  ) {
    this.#db = db;
    this.#units = units;
    this.#clock = clock;
  }

  /** `work` says whether anything changed: `null` when nothing did, and nothing is recorded. */
  async onPlatform<T>(
    staff: StaffContext,
    work: (
      tx: ControlTransaction,
    ) => Promise<Result<{ readonly value: T; readonly entry: ConsoleEntry | null }, AppError>>,
  ): Promise<T> {
    return this.#db.transaction(async (raw) => {
      const tx = asControlTransaction(raw);
      const { entry, value } = orProblem(await work(tx));
      if (entry !== null) await this.record(tx, staff, entry);
      return value;
    });
  }

  /** In the store's unit of work, which the modules' use cases join. */
  async inStore<T>(
    staff: StaffContext,
    storeId: Uuid,
    entry: Omit<ConsoleEntry, 'organizationId' | 'storeId'>,
    work: (tx: ControlTransaction) => Promise<Result<T, AppError>>,
  ): Promise<T> {
    const actor = { kind: 'system', task: 'platform_console' } as const;
    return this.#units.run({ storeId, actor }, async () => {
      const tx = this.#units.controlTransaction();
      invariant(tx !== undefined, 'A unit of work has a transaction');
      const [store] = await tx
        .select({ organizationId: stores.organizationId })
        .from(stores)
        .where(eq(stores.id, storeId));
      if (store === undefined) throw new AppErrorException(notFoundError('Store'));
      const value = orProblem(await work(tx));
      await this.record(tx, staff, {
        ...entry,
        // Verified boundary: a foreign key to the organizations' identifiers.
        organizationId: store.organizationId as Uuid,
        storeId,
      });
      return value;
    });
  }

  record(tx: ControlTransaction, staff: StaffContext, entry: ConsoleEntry): Promise<void> {
    return recordPlatformAudit(tx, {
      action: entry.action,
      actor: staffActor(staff),
      resourceType: entry.action.slice(0, entry.action.indexOf('.')),
      resourceId: entry.resourceId,
      ...(entry.summary === undefined ? {} : { summary: entry.summary }),
      occurredAt: this.#clock.now(),
      organizationId: entry.organizationId ?? null,
      storeId: entry.storeId ?? null,
    });
  }
}
