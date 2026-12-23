// Discount codes on a cart (commerce flows §9): what the cart's codes do to it now, on every
// recalculation; and the claim of a use when a payment is about to be made (P4-WP7), released if
// it comes to nothing. Both run in the caller's open unit of work.
//
// Limits hold under simultaneous use (DSC-002): a claim locks the discount's row first, so claims
// of one discount run one after another, each counting what those before it wrote; and the count
// itself moves in one conditional update. The lock is held until the caller's unit ends, so a
// checkout claims last, after everything that can fail or wait.
import { type AppError, err, type Money, ok, type Result, type Uuid } from '@sb/core';
import { multiplyMoney, type PricingDiscount, sumMoney } from '@sb/pricing';

import {
  type Basket,
  type Discount,
  type DiscountEvaluation,
  type DiscountRefusal,
  evaluateDiscount,
  refusalError,
} from '../domain/discount.ts';
import type { DiscountDependencies } from './ports.ts';
import { pricingDiscountOf } from './pricing.ts';

/** A code of a cart, and what it does. */
export interface EvaluatedCode {
  /** As the merchant writes it; as the cart has it once the discount is gone. */
  readonly code: string;
  readonly title: string;
  readonly kind: Discount['value']['kind'] | null;
  /** For the totals engine; `null` when it does not apply. */
  readonly pricing: PricingDiscount | null;
  /** Why it does not apply; `null` when it does. */
  readonly refusal: DiscountRefusal | null;
}

type RedeemingDependencies = Pick<DiscountDependencies, 'clock' | 'discounts' | 'catalog'>;

const NEVER_USED = { own: false, byCustomer: 0 };

async function evaluate(
  { clock, discounts, catalog }: RedeemingDependencies,
  discount: Discount | null,
  basket: Basket,
): Promise<{ readonly own: boolean; readonly evaluation: DiscountEvaluation }> {
  const uses = discount === null ? NEVER_USED : await discounts().usesOf(discount.id, basket);
  const collections =
    discount?.target.type === 'collections'
      ? await catalog.membershipsOf(
          [...new Set(basket.lines.map(({ productId }) => productId))],
          discount.target.ids,
        )
      : new Map<Uuid, ReadonlySet<Uuid>>();
  const total = (discount?.usedCount ?? 0) - (uses.own ? 1 : 0);
  return {
    own: uses.own,
    evaluation: evaluateDiscount(discount, basket, {
      use: { total, byCustomer: uses.byCustomer },
      collections,
      subtotal: sumMoney(
        basket.currency,
        basket.lines.map(({ unitPrice, quantity }) => multiplyMoney(unitPrice, quantity)),
      ),
      now: clock.now(),
    }),
  };
}

/** For the cart: what its codes do to it as it is now. */
export class CartDiscounts {
  readonly #deps: RedeemingDependencies;

  constructor(deps: RedeemingDependencies) {
    this.#deps = deps;
  }

  async evaluate(codes: readonly string[], basket: Basket): Promise<readonly EvaluatedCode[]> {
    const evaluated: EvaluatedCode[] = [];
    for (const code of codes) {
      const discount = await this.#deps.discounts().findByCode(code);
      const { evaluation } = await evaluate(this.#deps, discount, basket);
      evaluated.push({
        code: discount?.code ?? code,
        title: discount?.title ?? '',
        kind: discount?.value.kind ?? null,
        pricing:
          discount !== null && evaluation.applicable
            ? pricingDiscountOf(discount, evaluation.target, basket.currency)
            : null,
        refusal: evaluation.applicable ? null : evaluation.refusal,
      });
    }
    return evaluated;
  }

  /** The code as the merchant writes it when it applies to the basket, or why it does not. */
  async check(code: string, basket: Basket): Promise<Result<string, AppError>> {
    const discount = await this.#deps.discounts().findByCode(code);
    const { evaluation } = await evaluate(this.#deps, discount, basket);
    return evaluation.applicable
      ? ok(discount?.code ?? code)
      : err(refusalError(evaluation.refusal));
  }
}

/** For the checkout: uses of a discount, claimed and released (P4.5.3). */
export class DiscountRedemptions {
  readonly #deps: RedeemingDependencies & Pick<DiscountDependencies, 'ids'>;

  constructor(deps: RedeemingDependencies & Pick<DiscountDependencies, 'ids'>) {
    this.#deps = deps;
  }

  /**
   * Claims a use of `code` for the basket, which takes `amount` off it. Checks everything again
   * under the discount's lock. A cart that has claimed it already keeps its one use, which is
   * written anew. Answers the discount, or `discount_not_applicable` with nothing claimed.
   */
  async claim(code: string, basket: Basket, amount: Money): Promise<Result<Uuid, AppError>> {
    const repository = this.#deps.discounts();
    const found = await repository.findByCode(code);
    const discount = found === null ? null : await repository.find(found.id, { lock: true });
    const { own, evaluation } = await evaluate(this.#deps, discount, basket);
    if (!evaluation.applicable) return err(refusalError(evaluation.refusal));
    // What was refused as not found has no discount.
    if (discount === null) throw new Error('A discount that does not exist was applicable');
    const redemption = {
      discountId: discount.id,
      cartId: basket.cartId,
      customerId: basket.customerId,
      email: basket.email,
      amount: amount.amount,
    };
    if (own) {
      await repository.updateRedemption(redemption);
      return ok(discount.id);
    }
    if (!(await repository.take(discount.id))) {
      return err(refusalError({ reason: 'usage_limit_reached' }));
    }
    await repository.insertRedemption(
      { ...redemption, id: this.#deps.ids.next() },
      this.#deps.clock.now(),
    );
    return ok(discount.id);
  }

  /** Gives back what the cart claimed and no order has; nothing when it claimed nothing. */
  async release(cartId: Uuid): Promise<void> {
    await this.#deps.discounts().release(cartId);
  }

  /** Keeps for good what the cart claimed: it became this order. */
  async assignOrder(cartId: Uuid, orderId: Uuid, customerId: Uuid | null): Promise<void> {
    await this.#deps.discounts().assignOrder(cartId, orderId, customerId);
  }
}
