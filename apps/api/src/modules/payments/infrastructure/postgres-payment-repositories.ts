// The payments module's tables (data model §6) in the open unit of work of a store. The ledger is
// append-only: the runtime role may not change or delete a transaction.
import { isCurrencyCode, invariant, type Money, money, type Uuid } from '@sb/core';
import {
  paymentDisputes,
  paymentNotifications,
  paymentProviderConfigs,
  paymentSessions,
  transactions,
} from '@sb/db';
import { and, asc, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type {
  DisputeRepository,
  MethodRepository,
  NotificationRepository,
  NotificationStatus,
  PaymentDispute,
  PaymentSession,
  SealedCredentials,
  SessionRepository,
  OrderTransactionRecord,
  TransactionLedger,
  TransactionRecord,
} from '../application/ports.ts';
import type { PaymentMethod } from '../domain/method.ts';

type MethodRow = Pick<typeof paymentProviderConfigs.$inferSelect, keyof typeof METHOD_COLUMNS>;

/** Everything but the credentials, which are read alone and only for a call to the provider. */
const METHOD_COLUMNS = {
  id: paymentProviderConfigs.id,
  provider: paymentProviderConfigs.provider,
  mode: paymentProviderConfigs.mode,
  displayName: paymentProviderConfigs.displayName,
  isEnabled: paymentProviderConfigs.isEnabled,
  position: paymentProviderConfigs.position,
  credentialsHint: paymentProviderConfigs.credentialsHint,
  settings: paymentProviderConfigs.settings,
  createdAt: paymentProviderConfigs.createdAt,
  updatedAt: paymentProviderConfigs.updatedAt,
};

function methodOf({ id, isEnabled, settings, ...row }: MethodRow): PaymentMethod {
  return {
    ...row,
    // Verified boundary: identifiers are the UUIDs the database holds.
    id: id as Uuid,
    enabled: isEnabled,
    instructions: settings.instructions ?? '',
  };
}

function writableOf(method: PaymentMethod) {
  return {
    displayName: method.displayName,
    isEnabled: method.enabled,
    position: method.position,
    credentialsHint: method.credentialsHint,
    settings: method.instructions === '' ? {} : { instructions: method.instructions },
    updatedAt: method.updatedAt,
  };
}

const sealedColumns = (sealed: SealedCredentials) => ({
  credentialsEncrypted: sealed.ciphertext,
  credentialsKeyId: sealed.keyId,
});

class PostgresMethodRepository extends TenantRepository implements MethodRepository {
  #is(id: Uuid) {
    return and(this.ofStore(paymentProviderConfigs.storeId), eq(paymentProviderConfigs.id, id));
  }

  async lock(): Promise<void> {
    await this.tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`payment-methods:${this.storeId}`}, 0))`,
    );
  }

  async list(): Promise<readonly PaymentMethod[]> {
    const rows = await this.tx
      .select(METHOD_COLUMNS)
      .from(paymentProviderConfigs)
      .where(this.ofStore(paymentProviderConfigs.storeId))
      .orderBy(asc(paymentProviderConfigs.position), asc(paymentProviderConfigs.id));
    return rows.map(methodOf);
  }

  async find(id: Uuid): Promise<PaymentMethod | null> {
    const [row] = await this.tx
      .select(METHOD_COLUMNS)
      .from(paymentProviderConfigs)
      .where(this.#is(id));
    return row === undefined ? null : methodOf(row);
  }

  async credentials(id: Uuid): Promise<SealedCredentials | null> {
    const [row] = await this.tx
      .select({
        ciphertext: paymentProviderConfigs.credentialsEncrypted,
        keyId: paymentProviderConfigs.credentialsKeyId,
      })
      .from(paymentProviderConfigs)
      .where(this.#is(id));
    if (row === undefined || row.ciphertext === null || row.keyId === null) return null;
    return { ciphertext: row.ciphertext, keyId: row.keyId };
  }

  async insert(method: PaymentMethod, credentials: SealedCredentials | null): Promise<boolean> {
    const inserted = await this.tx
      .insert(paymentProviderConfigs)
      .values({
        ...writableOf(method),
        ...(credentials === null ? {} : sealedColumns(credentials)),
        id: method.id,
        storeId: this.storeId,
        provider: method.provider,
        mode: method.mode,
        createdAt: method.createdAt,
      })
      .onConflictDoNothing({
        target: [
          paymentProviderConfigs.storeId,
          paymentProviderConfigs.provider,
          paymentProviderConfigs.mode,
        ],
      })
      .returning({ id: paymentProviderConfigs.id });
    return inserted.length > 0;
  }

  async update(method: PaymentMethod, credentials?: SealedCredentials): Promise<void> {
    await this.tx
      .update(paymentProviderConfigs)
      .set({
        ...writableOf(method),
        ...(credentials === undefined ? {} : sealedColumns(credentials)),
      })
      .where(this.#is(method.id));
  }

  async disableOthers(
    { id, provider }: Pick<PaymentMethod, 'id' | 'provider'>,
    now: Date,
  ): Promise<void> {
    await this.tx
      .update(paymentProviderConfigs)
      .set({ isEnabled: false, updatedAt: now })
      .where(
        and(
          this.ofStore(paymentProviderConfigs.storeId),
          eq(paymentProviderConfigs.provider, provider),
          eq(paymentProviderConfigs.isEnabled, true),
          ne(paymentProviderConfigs.id, id),
        ),
      );
  }

  async isUsed(id: Uuid): Promise<boolean> {
    const [row] = await this.tx
      .select({ id: paymentSessions.id })
      .from(paymentSessions)
      .where(and(this.ofStore(paymentSessions.storeId), eq(paymentSessions.providerConfigId, id)))
      .limit(1);
    return row !== undefined;
  }

  async delete(id: Uuid): Promise<void> {
    await this.tx.delete(paymentProviderConfigs).where(this.#is(id));
  }
}

function amountOf(amount: number, currencyCode: string): Money {
  invariant(isCurrencyCode(currencyCode), `Unknown currency ${currencyCode} in a payment`);
  return money(amount, currencyCode);
}

function sessionOf(row: typeof paymentSessions.$inferSelect): PaymentSession {
  return {
    // Verified boundary: identifiers are the UUIDs the database holds.
    id: row.id as Uuid,
    cartId: row.cartId as Uuid,
    methodId: row.providerConfigId as Uuid,
    provider: row.provider,
    mode: row.mode,
    providerRef: row.providerRef,
    status: row.status,
    amount: amountOf(row.amount, row.currencyCode),
    idempotencyKey: row.idempotencyKey,
    redirectUrl: row.redirectUrl,
    errorCode: row.errorCode,
    risk: row.riskLevel === null ? null : { level: row.riskLevel, reasons: row.riskReasons },
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function disputeOf(row: typeof paymentDisputes.$inferSelect): PaymentDispute {
  return {
    // Verified boundary: identifiers are the UUIDs the database holds.
    id: row.id as Uuid,
    orderId: row.orderId as Uuid | null,
    sessionId: row.paymentSessionId as Uuid | null,
    provider: row.provider,
    providerRef: row.providerRef,
    status: row.status,
    reason: row.reason,
    amount: amountOf(row.amount, row.currencyCode),
    respondBy: row.respondBy,
    openedAt: row.openedAt,
    updatedAt: row.updatedAt,
    closedAt: row.closedAt,
  };
}

class PostgresDisputeRepository extends TenantRepository implements DisputeRepository {
  async #where(condition: ReturnType<typeof or>): Promise<readonly PaymentDispute[]> {
    const rows = await this.tx
      .select()
      .from(paymentDisputes)
      .where(and(this.ofStore(paymentDisputes.storeId), condition))
      .orderBy(asc(paymentDisputes.openedAt), asc(paymentDisputes.id));
    return rows.map(disputeOf);
  }

  ofOrder(orderId: Uuid): Promise<readonly PaymentDispute[]> {
    const payments = this.tx
      .select({ id: transactions.paymentSessionId })
      .from(transactions)
      .where(and(this.ofStore(transactions.storeId), eq(transactions.orderId, orderId)));
    return this.#where(
      or(eq(paymentDisputes.orderId, orderId), inArray(paymentDisputes.paymentSessionId, payments)),
    );
  }

  ofSession(sessionId: Uuid): Promise<readonly PaymentDispute[]> {
    return this.#where(eq(paymentDisputes.paymentSessionId, sessionId));
  }

  async insert({ sessionId, amount, ...dispute }: PaymentDispute): Promise<void> {
    await this.tx.insert(paymentDisputes).values({
      ...dispute,
      storeId: this.storeId,
      paymentSessionId: sessionId,
      amount: amount.amount,
      currencyCode: amount.currency,
    });
  }

  async update({ id, status, reason, amount, respondBy, ...at }: PaymentDispute): Promise<void> {
    await this.tx
      .update(paymentDisputes)
      .set({
        status,
        reason,
        amount: amount.amount,
        respondBy,
        updatedAt: at.updatedAt,
        closedAt: at.closedAt,
      })
      .where(and(this.ofStore(paymentDisputes.storeId), eq(paymentDisputes.id, id)));
  }
}

class PostgresSessionRepository extends TenantRepository implements SessionRepository {
  #is(id: Uuid) {
    return and(this.ofStore(paymentSessions.storeId), eq(paymentSessions.id, id));
  }

  async #one(condition: ReturnType<typeof and>, lock = false): Promise<PaymentSession | null> {
    const query = this.tx.select().from(paymentSessions).where(condition);
    const [row] = lock ? await query.for('update') : await query;
    return row === undefined ? null : sessionOf(row);
  }

  find(id: Uuid): Promise<PaymentSession | null> {
    return this.#one(this.#is(id));
  }

  findByKey(idempotencyKey: string): Promise<PaymentSession | null> {
    return this.#one(
      and(
        this.ofStore(paymentSessions.storeId),
        eq(paymentSessions.idempotencyKey, idempotencyKey),
      ),
    );
  }

  findByRef(provider: string, ref: string): Promise<PaymentSession | null> {
    return this.#one(
      and(
        this.ofStore(paymentSessions.storeId),
        eq(paymentSessions.provider, provider),
        eq(paymentSessions.providerRef, ref),
      ),
    );
  }

  async insert(session: PaymentSession, leasedUntil: Date): Promise<boolean> {
    const { methodId, amount, risk, ...row } = session;
    const inserted = await this.tx
      .insert(paymentSessions)
      .values({
        ...row,
        storeId: this.storeId,
        providerConfigId: methodId,
        amount: amount.amount,
        currencyCode: amount.currency,
        riskLevel: risk?.level ?? null,
        riskReasons: [...(risk?.reasons ?? [])],
        leasedUntil,
      })
      .onConflictDoNothing({ target: [paymentSessions.storeId, paymentSessions.idempotencyKey] })
      .returning({ id: paymentSessions.id });
    return inserted.length > 0;
  }

  async lease(id: Uuid, now: Date, until: Date): Promise<PaymentSession | null> {
    const [row] = await this.tx
      .update(paymentSessions)
      .set({ leasedUntil: until })
      .where(
        and(
          this.#is(id),
          or(isNull(paymentSessions.leasedUntil), lte(paymentSessions.leasedUntil, now)),
        ),
      )
      .returning();
    return row === undefined ? null : sessionOf(row);
  }

  async release(id: Uuid): Promise<void> {
    await this.tx.update(paymentSessions).set({ leasedUntil: null }).where(this.#is(id));
  }

  lock(id: Uuid): Promise<PaymentSession | null> {
    return this.#one(this.#is(id), true);
  }

  async save(session: PaymentSession): Promise<void> {
    await this.tx
      .update(paymentSessions)
      .set({
        status: session.status,
        providerRef: session.providerRef,
        redirectUrl: session.redirectUrl,
        errorCode: session.errorCode,
        riskLevel: session.risk?.level ?? null,
        riskReasons: [...(session.risk?.reasons ?? [])],
        updatedAt: session.updatedAt,
      })
      .where(this.#is(session.id));
  }

  async methodsUsedSince(since: Date): Promise<readonly Uuid[]> {
    const rows = await this.tx
      .selectDistinct({ id: paymentSessions.providerConfigId })
      .from(paymentSessions)
      .where(and(this.ofStore(paymentSessions.storeId), gte(paymentSessions.createdAt, since)));
    return rows.map(({ id }) => id as Uuid);
  }

  async overdue(before: Date, limit: number): Promise<readonly Uuid[]> {
    const rows = await this.tx
      .select({ id: paymentSessions.id })
      .from(paymentSessions)
      .where(
        and(
          this.ofStore(paymentSessions.storeId),
          inArray(paymentSessions.status, ['pending', 'requires_action', 'authorized']),
          lt(paymentSessions.expiresAt, before),
        ),
      )
      .orderBy(asc(paymentSessions.expiresAt))
      .limit(limit);
    return rows.map(({ id }) => id as Uuid);
  }
}

function transactionOf(
  row: typeof transactions.$inferSelect,
): Omit<TransactionRecord, 'sessionId'> {
  return {
    id: row.id as Uuid,
    kind: row.kind,
    status: row.status,
    amount: amountOf(row.amount, row.currencyCode),
    provider: row.provider,
    providerRef: row.providerRef,
    errorCode: row.errorCode,
    processedAt: row.processedAt,
  };
}

/** What a transaction follows from, by its kind. */
const PARENTS: Readonly<
  Partial<Record<TransactionRecord['kind'], readonly TransactionRecord['kind'][]>>
> = {
  capture: ['authorization'],
  void: ['authorization'],
  refund: ['sale', 'capture'],
};

class PostgresTransactionLedger extends TenantRepository implements TransactionLedger {
  async record(transaction: TransactionRecord): Promise<void> {
    const { sessionId, amount, ...row } = transaction;
    const parents = PARENTS[row.kind] ?? [];
    const parent =
      parents.length === 0
        ? undefined
        : (await this.ofSession(sessionId)).find(
            ({ kind, status }) => status === 'success' && parents.includes(kind),
          );
    await this.tx
      .insert(transactions)
      .values({
        ...row,
        storeId: this.storeId,
        paymentSessionId: sessionId,
        parentId: parent?.id ?? null,
        orderId: row.kind === 'refund' ? await this.orderOf(sessionId) : null,
        amount: amount.amount,
        currencyCode: amount.currency,
      })
      .onConflictDoNothing({
        target: [
          transactions.storeId,
          transactions.provider,
          transactions.providerRef,
          transactions.kind,
        ],
      });
  }

  async ofSession(sessionId: Uuid): Promise<readonly TransactionRecord[]> {
    const rows = await this.tx
      .select()
      .from(transactions)
      .where(and(this.ofStore(transactions.storeId), eq(transactions.paymentSessionId, sessionId)))
      .orderBy(asc(transactions.processedAt), asc(transactions.id));
    return rows.map((row) => ({ ...transactionOf(row), sessionId }));
  }

  async ofOrder(orderId: Uuid): Promise<readonly OrderTransactionRecord[]> {
    const rows = await this.tx
      .select()
      .from(transactions)
      .where(and(this.ofStore(transactions.storeId), eq(transactions.orderId, orderId)))
      .orderBy(asc(transactions.processedAt), asc(transactions.id));
    return rows.map((row) => ({
      ...transactionOf(row),
      sessionId: row.paymentSessionId as Uuid | null,
    }));
  }

  async recordByHand({
    amount,
    ...payment
  }: Parameters<TransactionLedger['recordByHand']>[0]): Promise<void> {
    await this.tx.insert(transactions).values({
      ...payment,
      storeId: this.storeId,
      status: 'success',
      amount: amount.amount,
      currencyCode: amount.currency,
    });
  }

  async orderOf(sessionId: Uuid): Promise<Uuid | null> {
    const [row] = await this.tx
      .select({ orderId: transactions.orderId })
      .from(transactions)
      .where(
        and(
          this.ofStore(transactions.storeId),
          eq(transactions.paymentSessionId, sessionId),
          isNotNull(transactions.orderId),
        ),
      )
      .limit(1);
    // Verified boundary: an order's identifier is a UUID.
    return (row?.orderId ?? null) as Uuid | null;
  }

  async assignOrder(sessionId: Uuid, orderId: Uuid): Promise<void> {
    await this.tx
      .update(transactions)
      .set({ orderId })
      .where(and(this.ofStore(transactions.storeId), eq(transactions.paymentSessionId, sessionId)));
  }
}

class PostgresNotificationRepository extends TenantRepository implements NotificationRepository {
  #is(id: Uuid) {
    return and(this.ofStore(paymentNotifications.storeId), eq(paymentNotifications.id, id));
  }

  async insert({ methodId, ...row }: Parameters<NotificationRepository['insert']>[0]) {
    await this.tx.insert(paymentNotifications).values({
      ...row,
      storeId: this.storeId,
      providerConfigId: methodId,
      status: 'received',
    });
  }

  async verify(
    id: Uuid,
    { eventId, ref }: { readonly eventId: string; readonly ref: string },
  ): Promise<Uuid> {
    const [own] = await this.tx.select().from(paymentNotifications).where(this.#is(id));
    invariant(own !== undefined, 'A notification is stored before it is verified');
    const ofEvent = and(
      this.ofStore(paymentNotifications.storeId),
      eq(paymentNotifications.providerConfigId, own.providerConfigId),
      eq(paymentNotifications.eventId, eventId),
    );
    // Two deliveries of one event at once: the second waits here for the first.
    await this.tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`payment-event:${own.providerConfigId}:${eventId}`}, 0))`,
    );
    const [first] = await this.tx
      .select({ id: paymentNotifications.id })
      .from(paymentNotifications)
      .where(ofEvent);
    await this.tx
      .update(paymentNotifications)
      .set(
        first === undefined
          ? { status: 'verified', eventId, providerRef: ref }
          : { status: 'duplicate', providerRef: ref },
      )
      .where(this.#is(id));
    return first === undefined ? id : (first.id as Uuid);
  }

  async find(id: Uuid) {
    const [row] = await this.tx.select().from(paymentNotifications).where(this.#is(id));
    if (row === undefined) return null;
    const { provider, providerRef, status } = row;
    return {
      id: row.id as Uuid,
      methodId: row.providerConfigId as Uuid,
      provider,
      providerRef,
      status,
    };
  }

  async settle(id: Uuid, status: NotificationStatus, now: Date): Promise<void> {
    await this.tx
      .update(paymentNotifications)
      .set({ status, processedAt: now })
      .where(this.#is(id));
  }

  async purge(before: Date, limit: number): Promise<number> {
    const old = this.tx
      .select({ id: paymentNotifications.id })
      .from(paymentNotifications)
      .where(
        and(
          this.ofStore(paymentNotifications.storeId),
          lt(paymentNotifications.receivedAt, before),
        ),
      )
      .limit(limit);
    const deleted = await this.tx
      .delete(paymentNotifications)
      .where(and(this.ofStore(paymentNotifications.storeId), inArray(paymentNotifications.id, old)))
      .returning({ id: paymentNotifications.id });
    return deleted.length;
  }
}

/** The repositories of the unit of work open when each is asked for. */
export function paymentRepositories(units: Pick<UnitOfWork, 'scope'>): {
  readonly methods: () => MethodRepository;
  readonly sessions: () => SessionRepository;
  readonly ledger: () => TransactionLedger;
  readonly disputes: () => DisputeRepository;
  readonly notifications: () => NotificationRepository;
} {
  return {
    methods: () => new PostgresMethodRepository(units.scope),
    sessions: () => new PostgresSessionRepository(units.scope),
    ledger: () => new PostgresTransactionLedger(units.scope),
    disputes: () => new PostgresDisputeRepository(units.scope),
    notifications: () => new PostgresNotificationRepository(units.scope),
  };
}
