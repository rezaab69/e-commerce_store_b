// What platform staff do to a customer's plan (PLT-004): more trial, credit, and exceptions to what
// the plan allows. Each joins the open transaction, in which the console writes the staff member's
// reason into the audit log.
import { type EntitlementKey, entitlementValueSchema, isEntitlementKey } from '@sb/contracts';
import {
  type AppError,
  appError,
  type Clock,
  err,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import type { ControlTransaction } from '../../../runtime/database/control-transaction.ts';
import { hasEndlessTrial } from '../domain/subscription.ts';
import { extendedTrialEnd } from '../domain/trial.ts';
import type { BillingLedger } from './billing-ports.ts';

export interface CreditGrant {
  /** Made by the client: a repeated request grants nothing more. */
  readonly requestId: Uuid;
  readonly organizationId: Uuid;
  /** In minor units, above zero. */
  readonly amount: number;
  readonly currencyCode: string;
  readonly reason: string;
  readonly now: Date;
}

export interface NewOverride {
  readonly storeId: Uuid;
  readonly key: EntitlementKey;
  readonly value: unknown;
  readonly reason: string;
  readonly expiresAt: Date | null;
  readonly staffId: Uuid;
  readonly now: Date;
}

export interface StaffBillingRecords {
  /** The currencies the platform's plans are priced in. */
  currencies(tx: ControlTransaction): Promise<readonly string[]>;
  /** `false` when the request was carried out before; `conflict` when it asked for something else. */
  grant(tx: ControlTransaction, credit: CreditGrant): Promise<boolean | 'conflict'>;
  setOverride(tx: ControlTransaction, override: NewOverride): Promise<void>;
  removeOverride(tx: ControlTransaction, storeId: Uuid, key: EntitlementKey): Promise<boolean>;
}

const NOT_ON_TRIAL = appError('conflict', 'Only a store that has never paid is on trial.');

const invalid = (path: string, code: string, message: string): AppError =>
  validationError([{ path, code, message }]);

export class StaffBilling {
  readonly #ledger: BillingLedger;
  readonly #records: StaffBillingRecords;
  readonly #clock: Clock;

  constructor(ledger: BillingLedger, records: StaffBillingRecords, clock: Clock) {
    this.#ledger = ledger;
    this.#records = records;
    this.#clock = clock;
  }

  /**
   * Gives a store more trial, from now when it is over. A store that was stopped for it works again
   * once the worker has followed `subscription.changed`.
   */
  extendTrial(storeId: Uuid, days: number): Promise<Result<{ trialEndsAt: Date }, AppError>> {
    return this.#ledger.transaction(async (records) => {
      const subscription = await records.subscriptions.find(storeId, { lock: true });
      if (subscription === null) return err(notFoundError('Store'));
      if (
        subscription.status === 'active' ||
        subscription.periodEnd !== null ||
        hasEndlessTrial(subscription)
      ) {
        return err(NOT_ON_TRIAL);
      }
      const now = this.#clock.now();
      const trialEndsAt = extendedTrialEnd(subscription.trialEndsAt, days, now);
      await records.subscriptions.update(
        subscription.id,
        { status: 'trialing', trialEndsAt, pastDueAt: null },
        now,
      );
      await records.announce(storeId, now);
      return ok({ trialEndsAt });
    });
  }

  /** Whether anything was granted now: `false` for a repeated request. */
  async grantCredit(
    tx: ControlTransaction,
    credit: Omit<CreditGrant, 'now'>,
  ): Promise<Result<boolean, AppError>> {
    const currencies = await this.#records.currencies(tx);
    if (!currencies.includes(credit.currencyCode)) {
      return err(invalid('currency', 'not_an_option', 'No plan is priced in this currency.'));
    }
    const granted = await this.#records.grant(tx, { ...credit, now: this.#clock.now() });
    return granted === 'conflict'
      ? err(appError('conflict', 'This request granted another credit before.'))
      : ok(granted);
  }

  /** The caller drops the store's cached entitlements once the transaction has committed. */
  async setOverride(
    tx: ControlTransaction,
    { key, ...override }: Omit<NewOverride, 'key' | 'now'> & { readonly key: string },
  ): Promise<Result<void, AppError>> {
    const now = this.#clock.now();
    if (!isEntitlementKey(key)) return err(notFoundError('Entitlement'));
    const value = entitlementValueSchema(key).safeParse(override.value);
    if (!value.success) {
      return err(invalid('value', 'invalid', `Is not a value of ${key}.`));
    }
    if (override.expiresAt !== null && override.expiresAt <= now) {
      return err(invalid('expiresAt', 'in_the_past', 'Lies in the past.'));
    }
    await this.#records.setOverride(tx, { ...override, key, value: value.data, now });
    return ok(undefined);
  }

  async removeOverride(
    tx: ControlTransaction,
    storeId: Uuid,
    key: string,
  ): Promise<Result<void, AppError>> {
    const removed = isEntitlementKey(key) && (await this.#records.removeOverride(tx, storeId, key));
    return removed ? ok(undefined) : err(notFoundError('Override'));
  }
}
