// The reads of payment integrity (P4.12.3), as `sb_system`, across stores: money no order has
// claimed and that has not gone back, and refunds that wait for their provider.
import type { Clock, Uuid } from '@sb/core';
import type { SystemDatabase } from '@sb/db/system';
import { sql } from 'drizzle-orm';

/** A payment has an order within five minutes (infrastructure §9). */
const PAYMENT_GRACE_MS = 5 * 60_000;
/** The refund's own job asks at least every quarter of an hour. */
const REFUND_GRACE_MS = 60 * 60_000;

export interface UnclaimedPayment {
  readonly storeId: Uuid;
  readonly sessionId: Uuid;
  readonly provider: string;
  readonly mode: 'test' | 'live';
  readonly status: 'authorized' | 'captured';
  /** In minor units. */
  readonly amount: number;
  readonly currencyCode: string;
  readonly since: Date;
}

export interface StuckRefund {
  readonly storeId: Uuid;
  readonly orderId: Uuid;
  readonly refundId: Uuid;
  readonly since: Date;
}

export class StuckPayments {
  readonly #db: SystemDatabase;
  readonly #clock: Clock;

  constructor(db: SystemDatabase, clock: Clock) {
    this.#db = db;
    this.#clock = clock;
  }

  /** The oldest first. */
  async payments(limit: number): Promise<readonly UnclaimedPayment[]> {
    const { rows } = await this.#db.execute<{
      storeId: Uuid;
      sessionId: Uuid;
      provider: string;
      mode: 'test' | 'live';
      status: 'authorized' | 'captured';
      amount: string;
      currencyCode: string;
      since: string;
    }>(sql`
      SELECT store_id AS "storeId", id AS "sessionId", provider, mode, status, amount,
             currency_code AS "currencyCode", since
        FROM (${this.#unclaimed()}) unclaimed
       ORDER BY since, id
       LIMIT ${limit}`);
    return rows.map((row) => ({
      ...row,
      amount: Number(row.amount),
      since: new Date(row.since),
    }));
  }

  async refunds(limit: number): Promise<readonly StuckRefund[]> {
    const { rows } = await this.#db.execute<{
      storeId: Uuid;
      orderId: Uuid;
      refundId: Uuid;
      since: string;
    }>(sql`
      SELECT store_id AS "storeId", order_id AS "orderId", id AS "refundId", created_at AS since
        FROM (${this.#pending()}) pending
       ORDER BY created_at, id
       LIMIT ${limit}`);
    return rows.map((row) => ({ ...row, since: new Date(row.since) }));
  }

  async counts(): Promise<{
    readonly live: number;
    readonly test: number;
    readonly refunds: number;
  }> {
    const { rows } = await this.#db.execute<{ live: number; test: number; refunds: number }>(sql`
      SELECT count(*) FILTER (WHERE mode = 'live')::int AS live,
             count(*) FILTER (WHERE mode = 'test')::int AS test,
             (SELECT count(*)::int FROM (${this.#pending()}) pending) AS refunds
        FROM (${this.#unclaimed()}) unclaimed`);
    return rows[0] ?? { live: 0, test: 0, refunds: 0 };
  }

  /** `transactions_store_id_processed_at_unclaimed_idx` holds the few rows this starts from. */
  #unclaimed() {
    const before = new Date(this.#clock.now().getTime() - PAYMENT_GRACE_MS).toISOString();
    return sql`
      SELECT s.store_id, s.id, s.provider, s.mode, s.status, s.amount, s.currency_code,
             min(t.processed_at) AS since
        FROM tenant.transactions t
        JOIN tenant.payment_sessions s ON s.store_id = t.store_id AND s.id = t.payment_session_id
       WHERE t.order_id IS NULL AND t.status = 'success'
         AND t.kind IN ('authorization', 'sale', 'capture')
         AND s.status IN ('authorized', 'captured')
         AND NOT EXISTS (
               SELECT 1 FROM tenant.transactions r
                WHERE r.store_id = s.store_id AND r.payment_session_id = s.id
                  AND r.status = 'success' AND r.kind IN ('void', 'refund'))
       GROUP BY s.store_id, s.id
      HAVING min(t.processed_at) < ${before}::timestamptz`;
  }

  #pending() {
    const before = new Date(this.#clock.now().getTime() - REFUND_GRACE_MS).toISOString();
    return sql`
      SELECT store_id, order_id, id, created_at
        FROM tenant.refunds
       WHERE status = 'pending' AND method = 'provider' AND created_at < ${before}::timestamptz`;
  }
}
