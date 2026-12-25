// Carts that staff fill for a customer (ORD-008; commerce flows §4.3), for the draft orders of the
// checkout module, in its open unit of work. Such a cart is priced, taxed, paid and turned into an
// order as any other. What it holds is the store's: items at the store's own prices, or that the
// catalog does not have, and a price of shipping agreed on. Its customer opens it by a link, gives
// what is missing and pays; they cannot change what is in it, and it does not expire.
import {
  type AppError,
  appError,
  type CurrencyCode,
  err,
  type FieldIssue,
  money,
  type Money,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';
import { multiplyMoney } from '@sb/pricing';

import { type CheckoutAddress, checkedAddress } from '../domain/checkout.ts';
import type { CartLineRecord } from '../domain/cart.ts';
import type { CartUseCases, CartView } from './carts.ts';
import {
  type CartDependencies,
  type CartRecord,
  type FixedShipping,
  PREPARED_LIFETIME_DAYS,
} from './ports.ts';

const CART_NOT_FOUND = notFoundError('Cart');
const IN_USE = appError('conflict', 'The customer is paying for this order right now.', {
  meta: { reason: 'being_paid' },
});
const COMPLETED = appError('conflict', 'This draft is an order already.', {
  meta: { reason: 'completed' },
});

export type PreparedLine = { readonly quantity: number } & (
  | {
      readonly variantId: Uuid;
      /** For one unit; `null` for the catalog's price. */
      readonly priceAmount: number | null;
    }
  | {
      readonly variantId: null;
      readonly title: string;
      readonly priceAmount: number;
      readonly taxable: boolean;
      readonly requiresShipping: boolean;
    }
);

export interface PreparedInput {
  readonly currencyCode: string;
  readonly customerId: Uuid | null;
  readonly email: string | null;
  readonly phone: string;
  readonly shippingAddress: CheckoutAddress | null;
  readonly billingAddress: CheckoutAddress | null;
  readonly note: string | null;
  readonly lines: readonly PreparedLine[];
  readonly shipping: FixedShipping | null;
}

interface PreparedDependencies extends Pick<
  CartDependencies,
  'carts' | 'catalog' | 'clock' | 'ids' | 'tokens'
> {
  readonly views: Pick<CartUseCases, 'viewOf'>;
  readonly links: Pick<PreparedCartLinks, 'tokenHashOf'>;
}

interface LinkDependencies extends Pick<CartDependencies, 'carts' | 'tokens'> {
  /** The token of a cart's link: secret, and the same each time. */
  readonly linkToken: (cartId: Uuid) => string;
}

/** The links of prepared carts, in either process. */
export class PreparedCartLinks {
  readonly #deps: LinkDependencies;

  constructor(deps: LinkDependencies) {
    this.#deps = deps;
  }

  tokenHashOf(id: Uuid): string {
    return this.#deps.tokens.hash(this.#deps.linkToken(id));
  }

  /** The token of the link that opens the cart, which it accepts from now on. */
  async openingToken(cart: Pick<CartRecord, 'id' | 'recoveryTokenHash'>): Promise<string> {
    const { carts, linkToken } = this.#deps;
    // Another when the platform's keys changed since; the links sent before then stop working.
    const hash = this.tokenHashOf(cart.id);
    // nosemgrep: ajinabraham.njsscan.crypto.timing_attack_node.node_timing_attack -- both hashes are the platform’s own; nobody sends one
    if (hash !== cart.recoveryTokenHash) await carts().setLinkToken(cart.id, hash);
    return linkToken(cart.id);
  }

  /** What an email with the link lists; `null` once the cart is gone or paid. */
  async summaryOf(id: Uuid): Promise<{
    readonly token: string;
    readonly currency: CurrencyCode;
    readonly lines: readonly {
      readonly title: string;
      readonly variantTitle: string;
      readonly quantity: number;
      readonly total: Money;
    }[];
  } | null> {
    const cart = await this.#deps.carts().find(id, { lock: false });
    if (cart?.isPrepared !== true || cart.status === 'completed') return null;
    // Verified boundary: a cart is created in its store's currency, which the platform knows.
    const currency = cart.currencyCode as CurrencyCode;
    const lines = await this.#deps.carts().lines(id);
    return {
      token: await this.openingToken(cart),
      currency,
      lines: lines.map((line) => ({
        title: line.productTitle,
        variantTitle: line.variantTitle,
        quantity: line.quantity,
        total: multiplyMoney(money(line.seenPriceAmount, currency), line.quantity),
      })),
    };
  }
}

export class PreparedCarts {
  readonly #deps: PreparedDependencies;

  constructor(deps: PreparedDependencies) {
    this.#deps = deps;
  }

  async create(input: PreparedInput): Promise<Result<CartView, AppError>> {
    const { carts, clock, ids, links, tokens } = this.#deps;
    const id = ids.next();
    const fields = this.#fieldsOf(input);
    if (!fields.ok) return fields;
    const lines = await this.#linesOf(input.lines);
    if (!lines.ok) return lines;
    const now = clock.now();
    await carts().insertCart({
      ...fields.value,
      id,
      // Nobody holds it: the link alone opens the cart.
      tokenHash: tokens.hash(tokens.create()),
      marketingOptIn: false,
      checkoutStartedAt: null,
      recoveryTokenHash: links.tokenHashOf(id),
      recoveryOpenedAt: null,
      snapshot: null,
      status: 'active',
      currencyCode: input.currencyCode,
      discountCodes: [],
      attributes: [],
      attribution: null,
      isPrepared: true,
      version: 1,
      createdAt: now,
    });
    for (const line of lines.value) await carts().insertLine(id, line, now);
    return this.view(id);
  }

  /** All of what it holds, but not who opened it. Refused while it is paid for, and once it was. */
  async replace(id: Uuid, input: PreparedInput): Promise<Result<CartView, AppError>> {
    const found = await this.#findForChange(id);
    if (!found.ok) return found;
    const fields = this.#fieldsOf(input);
    if (!fields.ok) return fields;
    const lines = await this.#linesOf(input.lines);
    if (!lines.ok) return lines;
    const { carts, clock } = this.#deps;
    const now = clock.now();
    for (const line of await carts().lines(id)) await carts().deleteLine(line.id);
    for (const line of lines.value) await carts().insertLine(id, line, now);
    await carts().updateCart(id, { ...fields.value, version: found.value.version + 1 });
    return this.view(id);
  }

  /** As its customer would pay it now; `lock` keeps it so until the unit ends. */
  async view(id: Uuid, { lock = false } = {}): Promise<Result<CartView, AppError>> {
    const cart = await this.#deps.carts().find(id, { lock });
    return cart?.isPrepared === true
      ? ok(await this.#deps.views.viewOf(cart))
      : err(CART_NOT_FOUND);
  }

  async delete(id: Uuid): Promise<Result<null, AppError>> {
    const found = await this.#findForChange(id);
    if (!found.ok) return found;
    await this.#deps.carts().deleteCart(id);
    return ok(null);
  }

  async #findForChange(id: Uuid): Promise<Result<CartRecord, AppError>> {
    const cart = await this.#deps.carts().find(id, { lock: true });
    if (cart?.isPrepared !== true) return err(CART_NOT_FOUND);
    if (cart.status === 'completed') return err(COMPLETED);
    return cart.status === 'locked' ? err(IN_USE) : ok(cart);
  }

  #fieldsOf(input: PreparedInput) {
    const addresses = {
      shippingAddress: input.shippingAddress,
      billingAddress: input.billingAddress,
    };
    const issues: FieldIssue[] = [];
    for (const path of ['shippingAddress', 'billingAddress'] as const) {
      const given = addresses[path];
      if (given === null) continue;
      const checked = checkedAddress(given, path);
      issues.push(...checked.issues);
      addresses[path] = checked.address;
    }
    if (issues.length > 0) return err(validationError(issues));
    const now = this.#deps.clock.now();
    return ok({
      customerId: input.customerId,
      email: input.email,
      phone: input.phone,
      ...addresses,
      note: input.note,
      fixedShipping: input.shipping,
      shippingRateCode: null,
      expiresAt: new Date(now.getTime() + PREPARED_LIFETIME_DAYS * 24 * 60 * 60 * 1000),
      updatedAt: now,
    });
  }

  /** The lines as the cart keeps them; an item of the catalog has to be one shoppers can buy. */
  async #linesOf(
    input: readonly PreparedLine[],
  ): Promise<Result<readonly CartLineRecord[], AppError>> {
    const ids = [...new Set(input.flatMap(({ variantId }) => variantId ?? []))];
    const variants = await this.#deps.catalog.cartVariants(ids);
    const issues: FieldIssue[] = [];
    const lines = input.flatMap((line, position): CartLineRecord[] => {
      const id = this.#deps.ids.next();
      const kept = { id, quantity: line.quantity, properties: [], position, seenAvailable: true };
      if (line.variantId === null) {
        const { priceAmount, requiresShipping, taxable, title } = line;
        return [
          {
            ...kept,
            // It names no variant; the line's own identifier tells it from the others.
            variantId: id,
            seenPriceAmount: priceAmount,
            productTitle: title,
            variantTitle: '',
            fixedPriceAmount: priceAmount,
            custom: { requiresShipping, taxable },
          },
        ];
      }
      const variant = variants.get(line.variantId);
      if (variant === undefined) {
        issues.push({
          path: `lines[${String(position)}].variantId`,
          code: 'unavailable',
          message: 'This product is not available for sale.',
        });
        return [];
      }
      return [
        {
          ...kept,
          variantId: line.variantId,
          seenPriceAmount: line.priceAmount ?? variant.priceAmount,
          productTitle: variant.productTitle,
          variantTitle: variant.title,
          fixedPriceAmount: line.priceAmount,
          custom: null,
        },
      ];
    });
    return issues.length > 0 ? err(validationError(issues)) : ok(lines);
  }
}
