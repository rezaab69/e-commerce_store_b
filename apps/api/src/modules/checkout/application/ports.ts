// What the checkout needs: the modules below it, each through its public interface, and a few ports
// of its own.
import type { AppError, Clock, IdGenerator, Result, Uuid } from '@sb/core';

import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import type { CartLocks, CartUseCases, CheckoutSnapshot } from '../../cart/index.ts';
import type { OrderCustomers } from '../../customers/index.ts';
import type { DiscountRedemptions } from '../../discounts/index.ts';
import type { InventoryReservations } from '../../inventory/index.ts';
import type { HeldPayments, OrderDraft, PlaceOrder } from '../../orders/index.ts';
import type { PaymentMethods, PaymentSessions } from '../../payments/index.ts';
import type { GetCheckoutSettings } from '../../tenancy/index.ts';

export type DraftStatus = 'open' | 'sent' | 'completed';

export interface DraftOrderRecord {
  readonly id: Uuid;
  readonly number: number;
  readonly cartId: Uuid;
  /** When it was last saved, for the list. */
  readonly totalAmount: number;
  readonly itemCount: number;
  readonly email: string;
  readonly customerName: string;
  readonly message: string;
  readonly sentAt: Date | null;
  readonly orderId: Uuid | null;
  readonly createdBy: Uuid | null;
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

interface DraftPosition {
  readonly at: Date;
  readonly id: Uuid;
}

export interface DraftOrderQuery {
  readonly limit: number;
  readonly after: DraftPosition | null;
  readonly q: string | null;
  readonly status: DraftStatus | null;
}

export interface DraftOrderRepository {
  find(id: Uuid, options: { readonly lock: boolean }): Promise<DraftOrderRecord | null>;
  findByCart(cartId: Uuid): Promise<DraftOrderRecord | null>;
  /** The newest first. */
  list(query: DraftOrderQuery): Promise<readonly DraftOrderRecord[]>;
  insert(draft: DraftOrderRecord): Promise<void>;
  update(draft: DraftOrderRecord): Promise<void>;
  /** The cart became the order; a cart that is no draft changes nothing. */
  placed(cartId: Uuid, orderId: Uuid, now: Date): Promise<void>;
}

/** What a cart keeps while it is being paid for. */
export interface FrozenCheckout extends CheckoutSnapshot {
  readonly methodId: Uuid;
  /** Staff take the money later (PAY-009); missing when it is taken at once. */
  readonly isHeld?: boolean;
  readonly order: OrderDraft;
  readonly buyer: Buyer;
}

/** Who buys, for the store's customers. */
export interface Buyer {
  /** The account the cart is saved in. */
  readonly customerId: Uuid | null;
  readonly acceptsMarketing: boolean;
}

export interface CheckoutUnits {
  run<T>(context: StoreContext, fn: () => Promise<T>): Promise<T>;
}

/** What operators see of the checkout: numbers alone (infrastructure §8). */
export interface CheckoutMeasures {
  /** An order was placed; counted once the open unit has committed. */
  placed(order: {
    /** The provider of its payment; `null` for one that is paid later or costs nothing. */
    readonly provider: string | null;
    readonly oversold: boolean;
    readonly test: boolean;
  }): Promise<void>;
  /** How long a payment that was made took to become an order, the provider's answers included. */
  completed(provider: string, ms: number): void;
  /** A payment no order can be made of: its money goes back. */
  returned(): void;
}

/** In either process: what turns a paid cart into an order. */
export interface CompletionDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly units: CheckoutUnits;
  readonly locks: CartLocks;
  readonly measures: CheckoutMeasures;
  readonly payments: PaymentSessions;
  readonly stock: Pick<InventoryReservations, 'commit'>;
  readonly discounts: Pick<DiscountRedemptions, 'assignOrder'>;
  readonly customers: OrderCustomers;
  readonly orders: PlaceOrder;
  /** A draft order keeps which order it became (ORD-008). */
  readonly drafts: () => Pick<DraftOrderRepository, 'placed'>;
  /** Orders follow what becomes of a payment that is held for them. */
  readonly held: Pick<HeldPayments, 'follow'>;
  /** Tells the people who run the platform; never anything about the shopper. */
  readonly alert: (
    message: string,
    about: { readonly storeId: Uuid; readonly payment: string },
  ) => void;
  readonly wait: (ms: number) => Promise<void>;
}

/** In the API: what the shopper does until then. */
export interface CheckoutDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly units: CheckoutUnits;
  readonly carts: Pick<CartUseCases, 'review'>;
  readonly locks: CartLocks;
  readonly payments: PaymentSessions;
  readonly methods: Pick<PaymentMethods, 'offered'>;
  readonly stock: Pick<InventoryReservations, 'hold'>;
  readonly discounts: Pick<DiscountRedemptions, 'claim'>;
  readonly settings: Pick<GetCheckoutSettings, 'execute'>;
  readonly work: {
    /** Settles the payment then, whatever became of it: once the open unit has committed. */
    settleAfter(paymentSessionId: Uuid, delayMs: number): Promise<void>;
  };
  readonly wait: (ms: number) => Promise<void>;
}

/** Carries a refusal out of a unit of work, which rolls back what it wrote. */
class Refused extends Error {
  readonly reason: AppError;

  constructor(reason: AppError) {
    super(reason.code);
    this.name = 'Refused';
    this.reason = reason;
  }
}

/** A unit of work that writes all of it or, when `fn` answers an error, nothing. */
export async function atomically<T>(
  units: CheckoutUnits,
  context: StoreContext,
  fn: () => Promise<Result<T, AppError>>,
): Promise<Result<T, AppError>> {
  try {
    return await units.run(context, async () => {
      const result = await fn();
      if (!result.ok) throw new Refused(result.error);
      return result;
    });
  } catch (error) {
    if (error instanceof Refused) return { ok: false, error: error.reason };
    throw error;
  }
}

export function isBusy(error: AppError): boolean {
  return error.code === 'conflict' && error.meta.reason === 'payment_busy';
}

const BUSY_WAITS_MS = [150, 300, 600, 1_000, 1_500];

/** Tries again for a few seconds while another call works on the same payment. */
export async function patiently<T>(
  wait: (ms: number) => Promise<void>,
  call: () => Promise<Result<T, AppError>>,
): Promise<Result<T, AppError>> {
  let result = await call();
  for (const ms of BUSY_WAITS_MS) {
    if (result.ok || !isBusy(result.error)) return result;
    await wait(ms);
    result = await call();
  }
  return result;
}
