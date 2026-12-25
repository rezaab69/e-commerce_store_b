// Abandoned checkouts (CHK-010; P6-WP3; commerce flows §3.1): a cart with an email whose shopper has
// stayed away. The worker finds each once and records `checkout.abandoned`; the notifications module
// decides about the email, and asks here for the cart and for the token of the link that opens it.
// That token is a second one of the same cart: the one in the shopper's own browser keeps working,
// and an order is told apart that was made after the link was followed.
import type { Clock, CurrencyCode, Money, Uuid } from '@sb/core';
import { money } from '@sb/core';
import { multiplyMoney, sumMoney } from '@sb/pricing';

import type { CartTokens } from './ports.ts';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** A cart left longer ago is not found any more: nobody wants a reminder of it. */
const ABANDONED_WITHIN_DAYS = 7;

/** Carts found per unit of work. */
export const DETECTION_BATCH = 200;

export type RecoveryEmail = 'queued' | 'sent' | 'failed' | 'no_consent' | 'not_needed' | 'off';

type AbandonedStatus = 'open' | 'recovered' | 'completed';

interface AbandonedLine {
  readonly title: string;
  readonly variantTitle: string;
  readonly quantity: number;
  /** As the shopper last saw it. */
  readonly unitAmount: number;
}

/** An abandoned cart, as it is stored. */
export interface AbandonedCartRecord {
  readonly id: Uuid;
  readonly email: string;
  readonly customerName: string;
  readonly marketingOptIn: boolean;
  readonly currencyCode: string;
  readonly discountCodes: readonly string[];
  readonly isCompleted: boolean;
  /** Whether its shopper can still open it. */
  readonly isLive: boolean;
  readonly lines: readonly AbandonedLine[];
  readonly recoveryEmail: RecoveryEmail | null;
  readonly openedAt: Date | null;
  readonly abandonedAt: Date;
  /** When the shopper last changed it. */
  readonly changedAt: Date;
}

export interface AbandonedCart extends Omit<AbandonedCartRecord, 'lines'> {
  readonly status: AbandonedStatus;
  readonly lines: readonly (Omit<AbandonedLine, 'unitAmount'> & { readonly total: Money })[];
  /** What the lines are worth, before discounts and costs. */
  readonly value: Money;
}

interface AbandonedPosition {
  readonly at: Date;
  readonly id: Uuid;
}

export interface AbandonedCartRepository {
  /**
   * Marks up to `limit` open carts with an email and lines whose expiry lies between the two, each
   * once; answers which.
   */
  mark(
    expiry: { readonly after: Date; readonly until: Date },
    limit: number,
    now: Date,
  ): Promise<readonly Uuid[]>;
  /** `null` for a cart that was never marked. */
  find(id: Uuid, now: Date): Promise<AbandonedCartRecord | null>;
  /** The newest first. */
  list(
    query: {
      readonly limit: number;
      readonly after: AbandonedPosition | null;
      readonly status: AbandonedStatus | null;
    },
    now: Date,
  ): Promise<readonly AbandonedCartRecord[]>;
  setRecoveryEmail(id: Uuid, status: RecoveryEmail): Promise<void>;
  setRecoveryToken(id: Uuid, hash: string): Promise<void>;
}

export interface AbandonedDependencies {
  readonly clock: Clock;
  readonly abandoned: () => AbandonedCartRepository;
  readonly events: { checkoutAbandoned(cartId: Uuid, occurredAt: Date): Promise<void> };
  readonly tokens: Pick<CartTokens, 'hash'>;
  /** The token of a cart's recovery link: secret, and the same each time. */
  readonly recoveryToken: (cartId: Uuid) => string;
  /** How long a cart lives after its last visit, which is how its expiry tells that visit. */
  readonly lifetimeDays: number;
}

function viewOf({ lines, ...cart }: AbandonedCartRecord): AbandonedCart {
  // Verified boundary: a cart is created in its store's currency, which the platform knows.
  const currency = cart.currencyCode as CurrencyCode;
  const priced = lines.map(({ unitAmount, ...line }) => ({
    ...line,
    total: multiplyMoney(money(unitAmount, currency), line.quantity),
  }));
  return {
    ...cart,
    status: !cart.isCompleted ? 'open' : cart.openedAt === null ? 'completed' : 'recovered',
    lines: priced,
    value: sumMoney(
      currency,
      priced.map(({ total }) => total),
    ),
  };
}

export class AbandonedCarts {
  readonly #deps: AbandonedDependencies;

  constructor(deps: AbandonedDependencies) {
    this.#deps = deps;
  }

  /** One batch, in the open unit of work: carts not visited for `afterHours`; how many it found. */
  async detect(afterHours: number): Promise<number> {
    const { abandoned, clock, events, lifetimeDays } = this.#deps;
    const now = clock.now();
    const expiryOfVisit = (ago: number) => new Date(now.getTime() - ago + lifetimeDays * DAY_MS);
    const found = await abandoned().mark(
      {
        after: expiryOfVisit(ABANDONED_WITHIN_DAYS * DAY_MS),
        until: expiryOfVisit(afterHours * HOUR_MS),
      },
      DETECTION_BATCH,
      now,
    );
    for (const id of found) await events.checkoutAbandoned(id, now);
    return found.length;
  }

  async find(id: Uuid): Promise<AbandonedCart | null> {
    const cart = await this.#deps.abandoned().find(id, this.#deps.clock.now());
    return cart === null ? null : viewOf(cart);
  }

  async list(
    query: Parameters<AbandonedCartRepository['list']>[0],
  ): Promise<readonly AbandonedCart[]> {
    return (await this.#deps.abandoned().list(query, this.#deps.clock.now())).map(viewOf);
  }

  /** What became of the email about it. */
  noteEmail(id: Uuid, status: RecoveryEmail): Promise<void> {
    return this.#deps.abandoned().setRecoveryEmail(id, status);
  }

  /** The token of the link that opens the cart, which it accepts from now on. */
  async openingToken(id: Uuid): Promise<string> {
    const token = this.#deps.recoveryToken(id);
    await this.#deps.abandoned().setRecoveryToken(id, this.#deps.tokens.hash(token));
    return token;
  }
}
