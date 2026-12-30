// Discounts on a cart (commerce flows §9): what its code and the store's automatic discounts do to it
// now, on every recalculation; and the claim of a use when a payment is about to be made (P4-WP7),
// released if it comes to nothing. Both run in the caller's open unit of work.
//
// Limits hold under simultaneous use (DSC-002): a claim locks the discount's row first, so claims
// of one discount run one after another, each counting what those before it wrote; and the count
// itself moves in one conditional update. The lock is held until the caller's unit ends, so a
// checkout claims last, after everything that can fail or wait, and always in the order of the
// identifiers, so that two checkouts with the same discounts never wait for each other.
import { type AppError, err, type Money, ok, type Result, type Uuid } from '@sb/core';
import { multiplyMoney, type PricingDiscount, sumMoney, unitsGot } from '@sb/pricing';

import { combined } from '../domain/combining.ts';
import {
  type Basket,
  type Discount,
  type DiscountEvaluation,
  type DiscountRefusal,
  type DiscountTarget,
  evaluateDiscount,
  isAutomatic,
  refusalError,
  stateOf,
} from '../domain/discount.ts';
import type { DiscountDependencies, UniqueCode } from './ports.ts';
import { pricingDiscountOf } from './pricing.ts';

/** A discount of a cart, by its code or automatic, and what it does. */
export interface EvaluatedDiscount {
  /** `null` once the discount is gone. */
  readonly id: Uuid | null;
  /** As the merchant writes it, or as the cart has it; `null` for an automatic one. */
  readonly code: string | null;
  readonly title: string;
  readonly kind: Discount['value']['kind'] | null;
  /** For the totals engine; `null` when it does not apply. */
  readonly pricing: PricingDiscount | null;
  /** Why it does not apply; `null` when it does. */
  readonly refusal: DiscountRefusal | null;
}

type RedeemingDependencies = Pick<
  DiscountDependencies,
  'clock' | 'codes' | 'discounts' | 'catalog' | 'audience'
>;

/** What a code that somebody entered stands for. */
interface Entered {
  readonly discount: Discount | null;
  /** The unique code itself; `null` for the discount's own code. */
  readonly unique: UniqueCode | null;
}

/** A discount's own code comes first, though a unique one be the same. */
async function enteredAs(
  { codes, discounts }: Pick<RedeemingDependencies, 'codes' | 'discounts'>,
  code: string,
): Promise<Entered> {
  const own = await discounts().findByCode(code);
  if (own !== null) return { discount: own, unique: null };
  const unique = await codes().find(code);
  return unique === null
    ? { discount: null, unique }
    : { discount: await discounts().find(unique.discountId, { lock: false }), unique };
}

/** Another cart had the code: it gives its discount once. */
const isSpent = (unique: UniqueCode | null, { cartId }: Basket): boolean =>
  unique !== null && unique.usedBy !== null && unique.usedBy !== cartId;

const SPENT = { applicable: false, refusal: { reason: 'usage_limit_reached' } } as const;

const NEVER_USED = { own: false, byCustomer: 0 };

const collectionsIn = (target: DiscountTarget): readonly Uuid[] =>
  target.type === 'collections' ? target.ids : [];

/** Every collection the discounts name, as bought or as got. */
const collectionsNamed = (discounts: readonly Discount[]): readonly Uuid[] => [
  ...new Set(
    discounts.flatMap(({ target, value }) => [
      ...collectionsIn(target),
      ...(value.kind === 'buy_x_get_y' ? collectionsIn(value.get) : []),
    ]),
  ),
];

/** What the discounts are evaluated against: asked once for all of them. */
interface BasketFacts {
  readonly collections: ReadonlyMap<Uuid, ReadonlySet<Uuid>>;
  readonly segments: ReadonlySet<Uuid>;
  readonly subtotal: Money;
}

async function factsFor(
  { catalog, audience }: RedeemingDependencies,
  discounts: readonly Discount[],
  { customerId, currency, lines }: Basket,
): Promise<BasketFacts> {
  const named = collectionsNamed(discounts);
  const among = [
    ...new Set(
      discounts.flatMap(({ eligibility }) =>
        eligibility.type === 'segments' ? eligibility.ids : [],
      ),
    ),
  ];
  return {
    collections:
      named.length === 0
        ? new Map()
        : await catalog.membershipsOf([...new Set(lines.map(({ productId }) => productId))], named),
    segments:
      customerId === null || among.length === 0
        ? new Set()
        : await audience.segmentsOf(customerId, among),
    subtotal: sumMoney(
      currency,
      lines.map(({ unitPrice, quantity }) => multiplyMoney(unitPrice, quantity)),
    ),
  };
}

function isMember({ eligibility }: Discount, basket: Basket, { segments }: BasketFacts): boolean {
  if (eligibility.type === 'everyone') return true;
  if (eligibility.type === 'segments') return eligibility.ids.some((id) => segments.has(id));
  return basket.customerId !== null && eligibility.ids.includes(basket.customerId);
}

async function evaluate(
  { clock, discounts }: RedeemingDependencies,
  discount: Discount | null,
  basket: Basket,
  facts: BasketFacts,
  claiming = false,
): Promise<{ readonly own: boolean; readonly evaluation: DiscountEvaluation }> {
  // Only a discount with a limit has uses to ask for; the claim asks for every one's.
  const isLimited =
    discount !== null && (discount.usageLimit !== null || discount.usageLimitPerCustomer !== null);
  const uses =
    discount !== null && (isLimited || claiming)
      ? await discounts().usesOf(discount.id, basket)
      : NEVER_USED;
  const total = (discount?.usedCount ?? 0) - (uses.own ? 1 : 0);
  return {
    own: uses.own,
    evaluation: evaluateDiscount(discount, basket, {
      use: { total, byCustomer: uses.byCustomer },
      collections: facts.collections,
      isMember: discount !== null && isMember(discount, basket, facts),
      isOfferMet: ({ buyQuantity, getQuantity }, buy, get) =>
        unitsGot({ buyQuantity, getQuantity, maxApplications: null, buy, get }, basket.lines).size >
        0,
      subtotal: facts.subtotal,
      now: clock.now(),
    }),
  };
}

const refusedAs = (
  discount: Discount | null,
  code: string,
  refusal: DiscountRefusal,
): EvaluatedDiscount => ({
  id: discount?.id ?? null,
  // A unique code is the cart's own; the discount has none.
  code: discount === null || discount.code === '' ? code : discount.code,
  title: discount?.title ?? '',
  kind: discount?.value.kind ?? null,
  pricing: null,
  refusal,
});

/** For the cart: what its codes and the store's automatic discounts do to it as it is now. */
export class CartDiscounts {
  readonly #deps: RedeemingDependencies;

  constructor(deps: RedeemingDependencies) {
    this.#deps = deps;
  }

  /**
   * Every code of the cart, those that do not apply with why, and the automatic discounts that do.
   * What applies applies together: the codes first, then the automatic ones by priority.
   */
  async evaluate(codes: readonly string[], basket: Basket): Promise<readonly EvaluatedDiscount[]> {
    if (basket.lines.length === 0 && codes.length === 0) return [];
    const repository = this.#deps.discounts();
    const entered = await Promise.all(
      codes.map(async (entry) => {
        const { discount, unique } = await enteredAs(this.#deps, entry);
        return { code: unique?.code ?? discount?.code ?? entry, discount, unique };
      }),
    );
    const automatic =
      basket.lines.length === 0 ? [] : await repository.automatic(this.#deps.clock.now());
    const tried: (Entered & { readonly code: string })[] = [
      ...entered,
      ...automatic.map((discount) => ({ code: '', discount, unique: null })),
    ];
    const known = tried.flatMap(({ discount }) => discount ?? []);
    const facts = await factsFor(this.#deps, known, basket);
    const evaluated: EvaluatedDiscount[] = [];
    const applicable: {
      readonly code: string;
      readonly discount: Discount;
      readonly pools: Extract<DiscountEvaluation, { applicable: true }>;
    }[] = [];
    for (const { code, discount, unique } of tried) {
      const evaluation = isSpent(unique, basket)
        ? SPENT
        : (await evaluate(this.#deps, discount, basket, facts)).evaluation;
      if (evaluation.applicable && discount !== null) {
        applicable.push({ code, discount, pools: evaluation });
      } else if (!evaluation.applicable && code !== '') {
        evaluated.push(refusedAs(discount, code, evaluation.refusal));
      }
    }
    const together = new Set(combined(applicable));
    for (const entry of applicable) {
      const { code, discount, pools } = entry;
      if (together.has(entry)) {
        evaluated.push({
          id: discount.id,
          code: isAutomatic(discount) ? null : code,
          title: discount.title,
          kind: discount.value.kind,
          pricing: pricingDiscountOf(
            isAutomatic(discount) ? discount : { ...discount, code },
            pools,
            basket.currency,
          ),
          refusal: null,
        });
      } else if (!isAutomatic(discount)) {
        evaluated.push(refusedAs(discount, code, { reason: 'not_combinable' }));
      }
    }
    return evaluated;
  }

  /** The code as the merchant writes it when it applies to the basket, or why it does not. */
  async check(code: string, basket: Basket): Promise<Result<string, AppError>> {
    const { discount, unique } = await enteredAs(this.#deps, code);
    if (isSpent(unique, basket)) return err(refusalError(SPENT.refusal));
    const facts = await factsFor(this.#deps, discount === null ? [] : [discount], basket);
    const { evaluation } = await evaluate(this.#deps, discount, basket, facts);
    return evaluation.applicable
      ? ok(unique?.code ?? discount?.code ?? code)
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
   * Claims a use of each discount for the basket, which it takes `amount` off. Checks everything
   * again under the discounts' locks. A cart that has claimed one already keeps its one use, which
   * is written anew. The first that no longer applies is answered as `discount_not_applicable`: the
   * caller's unit then takes the others back.
   */
  async claim(
    claims: readonly {
      readonly id: Uuid;
      /** That the cart has it by; `null` for an automatic one. */
      readonly code: string | null;
      readonly amount: Money;
    }[],
    basket: Basket,
  ): Promise<Result<null, AppError>> {
    for (const claim of claims.toSorted((a, b) => (a.id < b.id ? -1 : 1))) {
      const claimed = await this.#claim(claim, basket);
      if (!claimed.ok) return claimed;
    }
    return ok(null);
  }

  async #claim(
    {
      id,
      code,
      amount,
    }: { readonly id: Uuid; readonly code: string | null; readonly amount: Money },
    basket: Basket,
  ): Promise<Result<null, AppError>> {
    const repository = this.#deps.discounts();
    const discount = await repository.find(id, { lock: true });
    const facts = await factsFor(this.#deps, discount === null ? [] : [discount], basket);
    const { own, evaluation } = await evaluate(this.#deps, discount, basket, facts, true);
    if (!evaluation.applicable) return err(refusalError(evaluation.refusal));
    let codeId: Uuid | null = null;
    if (discount?.uniqueCodes === true) {
      // Read after the lock: whoever claimed the code before has written it.
      const unique = code === null ? null : await this.#deps.codes().find(code);
      if (unique?.discountId !== id) return err(refusalError({ reason: 'not_found' }));
      if (isSpent(unique, basket)) return err(refusalError(SPENT.refusal));
      codeId = unique.id;
    }
    const redemption = {
      codeId,
      discountId: id,
      cartId: basket.cartId,
      customerId: basket.customerId,
      email: basket.email,
      amount: amount.amount,
    };
    if (own) {
      await repository.updateRedemption(redemption);
      return ok(null);
    }
    if (!(await repository.take(id))) {
      return err(refusalError({ reason: 'usage_limit_reached' }));
    }
    await repository.insertRedemption(
      { ...redemption, id: this.#deps.ids.next() },
      this.#deps.clock.now(),
    );
    return ok(null);
  }

  /** The code as the merchant writes it, while a cart could use it; whether one may is its own. */
  async offered(code: string): Promise<string | null> {
    const { discount, unique } = await enteredAs(this.#deps, code);
    if (unique !== null && unique.usedBy !== null) return null;
    if (discount === null || stateOf(discount, this.#deps.clock.now()) !== 'active') return null;
    const { usageLimit, usedCount } = discount;
    return usageLimit !== null && usedCount >= usageLimit ? null : (unique?.code ?? discount.code);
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
