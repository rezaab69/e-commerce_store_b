// The cart's use cases (P4-WP2; commerce flows §3): create a cart, read it, change its note and
// attributes, add, change and remove lines, apply and remove a discount code, claim it for a
// signed-in customer. Each runs in the caller's
// open unit of work of the store. A change locks the cart's row first, so concurrent changes to
// one cart apply one after another, each to the cart as the one before left it. Every answer is
// recalculated from live prices and stock (P4.2.5), and keeps what the shopper saw so that the
// next answer can say what changed since. The nightly cleanup is `cleanup.ts`.
import {
  appError,
  type AppError,
  type CurrencyCode,
  err,
  money,
  type Money,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import { type Basket, type EvaluatedDiscount, refusalError } from '../../discounts/index.ts';
import type { ShippingQuote } from '../../shipping/index.ts';
import {
  availabilityOf,
  type CartLineRecord,
  type CartNotice,
  type CartProperty,
  checkLineCount,
  checkQuantity,
  type LineAvailability,
  type LiveLine,
  matchingLine,
  mergeLines,
  noticesOf,
  type CustomItem,
} from '../domain/cart.ts';
import { type CheckoutAddress, checkedAddress } from '../domain/checkout.ts';
import { type LineAmounts, merchandiseOf, priceCart, type PricedCart } from './pricing.ts';
import {
  type CartChange,
  type CartDependencies,
  type CartRecord,
  type CartTaxes,
  type CartVariant,
  PREPARED_LIFETIME_DAYS,
} from './ports.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

/** The code of the shipping staff agreed on for a prepared cart. */
const FIXED_RATE = 'fixed';

const PREPARED = appError('conflict', 'The store put this order together: its items are fixed.', {
  meta: { reason: 'prepared' },
});

const CART_NOT_FOUND = notFoundError('Cart');
const LINE_NOT_FOUND = notFoundError('Cart line');

export interface LineInput {
  readonly variantId: Uuid;
  readonly quantity: number;
  readonly properties: readonly CartProperty[];
}

/** A line as the shopper sees it now. */
interface CartLineView {
  readonly line: CartLineRecord;
  /** `undefined` once shoppers can no longer buy it. */
  readonly variant: CartVariant | undefined;
  readonly availability: LineAvailability;
  readonly amounts: LineAmounts;
}

export interface CartDiscountView extends Pick<
  EvaluatedDiscount,
  'id' | 'code' | 'title' | 'kind' | 'refusal'
> {
  /** What it takes off. */
  readonly amount: Money;
}

export interface CartView {
  readonly cart: CartRecord;
  readonly lines: readonly CartLineView[];
  readonly totals: PricedCart['totals'];
  /** The cart's codes, those that do not apply included, and the automatic discounts that do. */
  readonly discounts: readonly CartDiscountView[];
  readonly notices: readonly CartNotice[];
  readonly requiresShipping: boolean;
  /** What it can be shipped with; `address_needed` until the destination is known. */
  readonly shipping: ShippingQuote | { readonly kind: 'address_needed' };
  /** The rate chosen, while it is offered. */
  readonly shippingRate: OfferedRate | null;
  readonly taxes: CartTaxes;
  /** What discounts are claimed for. */
  readonly basket: Basket;
}

type OfferedRate = Extract<ShippingQuote, { kind: 'rates' }>['rates'][number];

/** What the checkout asks of the shopper; what is left out stays as it is. */
export interface CartDetails {
  readonly note?: string | null;
  readonly attributes?: readonly CartProperty[];
  readonly email?: string;
  readonly phone?: string;
  readonly shippingAddress?: CheckoutAddress | null;
  readonly billingAddress?: CheckoutAddress | null;
  readonly marketingOptIn?: boolean;
}

/** Who asks for a cart: its identifier and the token that proves it. */
export interface CartKey {
  readonly cartId: Uuid;
  readonly token: string;
}

/** An item staff wrote, as the catalog would answer it. */
function customVariant(
  line: CartLineRecord,
  { requiresShipping, taxable }: CustomItem,
): CartVariant {
  return {
    id: line.variantId,
    productId: line.variantId,
    productHandle: '',
    title: '',
    productTitle: line.productTitle,
    sku: null,
    optionValues: [],
    // A custom item has a price of its own (`cart_lines_custom_check`).
    priceAmount: line.fixedPriceAmount ?? 0,
    compareAtAmount: null,
    imageId: null,
    taxable,
    requiresShipping,
    weightGrams: null,
  };
}

function atFixedPrice(
  variant: CartVariant | undefined,
  { fixedPriceAmount }: CartLineRecord,
): CartVariant | undefined {
  return variant === undefined || fixedPriceAmount === null
    ? variant
    : { ...variant, priceAmount: fixedPriceAmount, compareAtAmount: null };
}

export class CartUseCases {
  readonly #deps: CartDependencies;

  constructor(deps: CartDependencies) {
    this.#deps = deps;
  }

  #expiry(now: Date, { isPrepared }: Pick<CartRecord, 'isPrepared'>): Date {
    const days = isPrepared ? PREPARED_LIFETIME_DAYS : this.#deps.lifetimeDays;
    return new Date(now.getTime() + days * DAY_MS);
  }

  /** The cart the key proves, if it is still there; any other answers `not_found`, all alike. */
  async #find(key: CartKey, lock: boolean): Promise<Result<CartRecord, AppError>> {
    const cart = await this.#deps.carts().find(key.cartId, { lock });
    if (
      cart === null ||
      !this.#isProvenBy(key.token, cart) ||
      cart.status === 'expired' ||
      cart.expiresAt.getTime() <= this.#deps.clock.now().getTime()
    ) {
      return err(CART_NOT_FOUND);
    }
    return ok(cart);
  }

  /** Its own token, or that of the link in a recovery email (CHK-010). */
  #isProvenBy(token: string, cart: CartRecord): boolean {
    return this.#deps.tokens.matches(token, cart.tokenHash) || this.#isRecovering(token, cart);
  }

  #isRecovering(token: string, { recoveryTokenHash }: CartRecord): boolean {
    return recoveryTokenHash !== null && this.#deps.tokens.matches(token, recoveryTokenHash);
  }

  /**
   * The cart, locked, if it may change: a completed cart may not. One being paid for has to be
   * released first (`CartLocks`), which asks the payment provider, so not in this unit.
   */
  async #findForChange(key: CartKey): Promise<Result<CartRecord, AppError>> {
    const found = await this.#find(key, true);
    if (!found.ok) return found;
    if (found.value.status === 'completed') {
      return err(appError('conflict', 'This cart has been checked out and can no longer change.'));
    }
    if (found.value.status === 'locked') {
      return err(appError('cart_locked', 'This cart is being paid for and cannot change.'));
    }
    return found;
  }

  /** As `#findForChange`, for what is in the cart: that of a prepared cart is the store's. */
  async #findToFill(key: CartKey): Promise<Result<CartRecord, AppError>> {
    const found = await this.#findForChange(key);
    return found.ok && found.value.isPrepared ? err(PREPARED) : found;
  }

  async #live(
    cart: Pick<CartRecord, 'id' | 'status'>,
    lines: readonly CartLineRecord[],
  ): Promise<readonly LiveLine[]> {
    const ids = [
      ...new Set(lines.filter(({ custom }) => custom === null).map(({ variantId }) => variantId)),
    ];
    const [variants, stock] = await Promise.all([
      this.#deps.catalog.cartVariants(ids),
      this.#deps.stock.stockOf(ids),
    ]);
    // What a cart being paid for holds is its own.
    const held =
      cart.status === 'locked' ? await this.#deps.holds.heldBy(cart.id) : new Map<Uuid, number>();
    // The units of a variant across its lines count together against its stock.
    const units = new Map<Uuid, number>();
    for (const { variantId, quantity } of lines) {
      units.set(variantId, (units.get(variantId) ?? 0) + quantity);
    }
    return lines.map((line) => {
      if (line.custom !== null) {
        const availability = { available: true, reason: null, quantityAvailable: null } as const;
        return { line, variant: customVariant(line, line.custom), availability };
      }
      const variant = atFixedPrice(variants.get(line.variantId), line);
      const level = stock.get(line.variantId);
      const shared =
        level?.limited !== true
          ? level
          : {
              ...level,
              available: Math.max(
                0,
                level.available +
                  (held.get(line.variantId) ?? 0) -
                  ((units.get(line.variantId) ?? 0) - line.quantity),
              ),
            };
      return { line, variant, availability: availabilityOf(line.quantity, variant, shared) };
    });
  }

  /** The cart as discounts see it: the lines that are sold count, as they do in the totals. */
  #basket(cart: CartRecord, live: readonly LiveLine[]): Basket {
    // Verified boundary: a cart is created in its store's currency, which the platform knows.
    const currency = cart.currencyCode as CurrencyCode;
    return {
      cartId: cart.id,
      customerId: cart.customerId,
      email: cart.email,
      currency,
      lines: live.flatMap(({ line, variant }) => {
        if (variant === undefined) return [];
        // `#live` reads the catalog's variants, which name their product.
        const { productId, priceAmount } = variant as CartVariant;
        const unitPrice = money(priceAmount, currency);
        return [{ id: line.id, productId, quantity: line.quantity, unitPrice }];
      }),
    };
  }

  /**
   * The cart as the shopper sees it now. With `write`, the cart is locked and what the shopper
   * sees is kept; without, `unseen` says whether something changed that a read must keep.
   */
  async #view(cart: CartRecord, write: boolean): Promise<CartView & { readonly unseen: boolean }> {
    const repository = this.#deps.carts();
    const lines = await repository.lines(cart.id);
    const live = await this.#live(cart, lines);
    const { notices, seen } = noticesOf(live);
    if (seen.length > 0 && write) await repository.saveSeen(seen, this.#deps.clock.now());
    const basket = this.#basket(cart, live);
    // The prices of a prepared cart are what staff agreed on: nothing comes off them.
    const evaluated = cart.isPrepared
      ? []
      : await this.#deps.discounts.evaluate(cart.discountCodes, basket);
    const discounts = evaluated.flatMap(({ pricing }) => pricing ?? []);
    const requiresShipping = live.some(
      ({ variant }) => (variant as CartVariant | undefined)?.requiresShipping === true,
    );
    const taxes = await this.#taxesOf(cart, requiresShipping);
    const goods = priceCart(basket.currency, live, taxes, discounts);
    const shipping = await this.#shippingOf(cart, live, merchandiseOf(goods).amount);
    const shippingRate =
      shipping.kind === 'rates'
        ? (shipping.rates.find(
            ({ code }) => code === FIXED_RATE || code === cart.shippingRateCode,
          ) ?? null)
        : null;
    const priced =
      shippingRate === null
        ? goods
        : priceCart(basket.currency, live, taxes, discounts, {
            title: shippingRate.name,
            code: shippingRate.code,
            amount: money(shippingRate.amount, basket.currency),
          });
    return {
      unseen: !write && seen.length > 0,
      basket,
      requiresShipping,
      shipping,
      shippingRate,
      taxes,
      cart,
      lines: live.map(({ line, variant, availability }) => {
        const amounts = priced.lines.get(line.id);
        // priceCart answers every line it was given.
        if (amounts === undefined) throw new Error(`Line ${line.id} was not priced`);
        return { line, variant: variant as CartVariant | undefined, availability, amounts };
      }),
      totals: priced.totals,
      discounts: evaluated.map(({ id, code, title, kind, pricing, refusal }) => ({
        id,
        code,
        title,
        kind,
        refusal,
        amount:
          priced.totals.discounts.find((priced) => priced.id === pricing?.id)?.amount ??
          money(0, basket.currency),
      })),
      notices,
    };
  }

  /** Where the shopper is, once the checkout knows it; what does not ship is taxed by billing. */
  #taxesOf(cart: CartRecord, requiresShipping: boolean): Promise<CartTaxes> {
    const known = requiresShipping
      ? cart.shippingAddress !== null
      : cart.email !== null || cart.billingAddress !== null;
    if (!known) return this.#deps.taxes.beforeDestination();
    return this.#deps.taxes.forSale({
      shipping: requiresShipping ? cart.shippingAddress : null,
      billing: cart.billingAddress,
    });
  }

  async #shippingOf(
    cart: CartRecord,
    live: readonly LiveLine[],
    merchandiseAmount: number,
  ): Promise<CartView['shipping']> {
    const lines = live.flatMap(({ line, variant }) => {
      if (variant === undefined) return [];
      const { requiresShipping, weightGrams } = variant as CartVariant;
      return [{ quantity: line.quantity, requiresShipping, weightGrams }];
    });
    if (!lines.some(({ requiresShipping }) => requiresShipping)) return { kind: 'not_required' };
    if (cart.fixedShipping !== null) {
      const rate = { ...cart.fixedShipping, code: FIXED_RATE, deliveryEstimate: '' };
      return { kind: 'rates', rates: [{ ...rate, method: 'shipping', instructions: '' }] };
    }
    if (cart.shippingAddress === null) return { kind: 'address_needed' };
    return this.#deps.shipping.quote(lines, merchandiseAmount, cart.shippingAddress);
  }

  /** The cart after a change: its version and expiry moved on, then seen as it is now. */
  async #changed(
    cart: CartRecord,
    change: Omit<CartChange, 'version' | 'expiresAt' | 'updatedAt'> = {},
  ): Promise<CartView> {
    const now = this.#deps.clock.now();
    const next: CartRecord = {
      ...cart,
      ...change,
      version: cart.version + 1,
      expiresAt: this.#expiry(now, cart),
      updatedAt: now,
    };
    await this.#deps.carts().updateCart(cart.id, {
      ...change,
      version: next.version,
      expiresAt: next.expiresAt,
      updatedAt: now,
    });
    return this.#view(next, true);
  }

  /** Checks a line that grows to `quantity` units of its variant, counting its other lines. */
  async #checkGrowth(
    lines: readonly CartLineRecord[],
    variantId: Uuid,
    quantity: number,
    path: string,
    /** The lines whose units `quantity` already counts. */
    except: ReadonlySet<Uuid>,
  ): Promise<Result<CartVariant, AppError>> {
    const [variants, stock] = await Promise.all([
      this.#deps.catalog.cartVariants([variantId]),
      this.#deps.stock.stockOf([variantId]),
    ]);
    const variant = variants.get(variantId);
    const level = stock.get(variantId);
    const others = lines
      .filter((line) => line.variantId === variantId && !except.has(line.id))
      .reduce((sum, line) => sum + line.quantity, 0);
    const checked = checkQuantity(
      quantity,
      variant,
      level === undefined ? undefined : { ...level, available: level.available - others },
      path,
    );
    if (!checked.ok) return checked;
    // checkQuantity refuses a variant that is not sold.
    if (variant === undefined) throw new Error(`Variant ${variantId} was accepted unsold`);
    return ok(variant);
  }

  #newLine(input: LineInput, variant: CartVariant, position: number): CartLineRecord {
    return {
      id: this.#deps.ids.next(),
      variantId: input.variantId,
      quantity: input.quantity,
      properties: input.properties,
      position,
      seenPriceAmount: variant.priceAmount,
      seenAvailable: true,
      productTitle: variant.productTitle,
      variantTitle: variant.title,
      fixedPriceAmount: null,
      custom: null,
    };
  }

  /** A new cart, in the store's currency, with its token: the only time the token is answered. */
  async create(input: {
    readonly currencyCode: string;
    readonly lines: readonly LineInput[];
    readonly note: string | null;
    readonly attributes: readonly CartProperty[];
  }): Promise<Result<{ readonly view: CartView; readonly token: string }, AppError>> {
    const now = this.#deps.clock.now();
    const token = this.#deps.tokens.create();
    const cart: CartRecord = {
      id: this.#deps.ids.next(),
      tokenHash: this.#deps.tokens.hash(token),
      customerId: null,
      email: null,
      phone: '',
      shippingAddress: null,
      billingAddress: null,
      shippingRateCode: null,
      marketingOptIn: false,
      checkoutStartedAt: null,
      recoveryTokenHash: null,
      recoveryOpenedAt: null,
      snapshot: null,
      status: 'active',
      currencyCode: input.currencyCode,
      discountCodes: [],
      note: input.note,
      attributes: input.attributes,
      attribution: null,
      isPrepared: false,
      fixedShipping: null,
      version: 1,
      expiresAt: this.#expiry(now, { isPrepared: false }),
      createdAt: now,
      updatedAt: now,
    };
    const lines: CartLineRecord[] = [];
    for (const [index, entry] of input.lines.entries()) {
      const existing = matchingLine(lines, entry.variantId, entry.properties);
      const quantity = (existing?.quantity ?? 0) + entry.quantity;
      const checked = await this.#checkGrowth(
        lines,
        entry.variantId,
        quantity,
        `lines[${String(index)}].${existing === undefined ? 'variantId' : 'quantity'}`,
        new Set(existing === undefined ? [] : [existing.id]),
      );
      if (!checked.ok) return checked;
      if (existing === undefined) {
        lines.push(this.#newLine(entry, checked.value, lines.length));
      } else {
        lines[lines.indexOf(existing)] = { ...existing, quantity };
      }
    }
    const repository = this.#deps.carts();
    await repository.insertCart(cart);
    for (const line of lines) await repository.insertLine(cart.id, line, now);
    return ok({ view: await this.#view(cart, true), token });
  }

  /**
   * Makes the cart of this device the signed-in customer's, merged with those left on other devices
   * (CRT-004). Without a cart on this device, the customer's last one comes back. The cart gets a
   * new token, as only the hash of its own is known; the device that held it claims again. The
   * cart of another customer is not taken. Nothing is refused for its stock: the cart says what
   * cannot be bought, as after any other change.
   */
  async claim(
    customerId: Uuid,
    device: CartKey | null,
  ): Promise<Result<{ readonly view: CartView; readonly token: string }, AppError>> {
    const repository = this.#deps.carts();
    const now = this.#deps.clock.now().getTime();
    const carts = (await repository.claimable(customerId, device?.cartId ?? null)).filter(
      (cart) =>
        cart.expiresAt.getTime() > now &&
        (cart.customerId === customerId ||
          (cart.customerId === null && device !== null && this.#isProvenBy(device.token, cart))),
    );
    const kept = carts.find(({ id }) => id === device?.cartId) ?? carts[0];
    if (kept === undefined) return err(CART_NOT_FOUND);
    const others = carts.filter(({ id }) => id !== kept.id);
    const lines: CartLineRecord[] = [];
    for (const other of others) lines.push(...(await repository.lines(other.id)));
    const { raised, added } = mergeLines(await repository.lines(kept.id), lines);
    const at = this.#deps.clock.now();
    for (const { id, quantity } of raised) await repository.updateLine(id, { quantity }, at);
    for (const line of added) {
      await repository.insertLine(kept.id, { ...line, id: this.#deps.ids.next() }, at);
    }
    for (const { id } of others) await repository.deleteCart(id);
    const token = this.#deps.tokens.create();
    const view = await this.#changed(kept, {
      tokenHash: this.#deps.tokens.hash(token),
      customerId,
      // One code per cart: this device's, or else the last one entered elsewhere.
      discountCodes:
        kept.discountCodes.length > 0
          ? kept.discountCodes
          : (others.find(({ discountCodes }) => discountCodes.length > 0)?.discountCodes ?? []),
      note: kept.note ?? others.find(({ note }) => note !== null)?.note ?? null,
      attributes:
        kept.attributes.length > 0
          ? kept.attributes
          : (others.find(({ attributes }) => attributes.length > 0)?.attributes ?? []),
    });
    return ok({ view, token });
  }

  /**
   * The cart, recalculated. What the shopper is told changed is kept as seen, so it is told once;
   * a visit also moves the cart's expiry on, at most once a day.
   */
  async get(key: CartKey): Promise<Result<CartView, AppError>> {
    const found = await this.#find(key, false);
    if (!found.ok) return found;
    const now = this.#deps.clock.now();
    const stale =
      found.value.expiresAt.getTime() < this.#expiry(now, found.value).getTime() - DAY_MS;
    // The page the link leads to reads the cart: this is when its shopper is back.
    const returns =
      found.value.recoveryOpenedAt === null &&
      found.value.status === 'active' &&
      this.#isRecovering(key.token, found.value);
    const { unseen, ...view } = await this.#view(found.value, false);
    if (!stale && !unseen && !returns) return ok(view);
    // Something to keep: read again under the lock, so that a concurrent change is not undone.
    const locked = await this.#find(key, true);
    if (!locked.ok) return locked;
    if (returns) await this.#deps.carts().opened(locked.value.id, now);
    if (stale) {
      const expiresAt = this.#expiry(now, locked.value);
      await this.#deps.carts().touch(locked.value.id, expiresAt);
      return ok(await this.#view({ ...locked.value, expiresAt }, true));
    }
    return ok(await this.#view(locked.value, true));
  }

  /** A cart another module found, as its shopper would see it now; it keeps nothing as seen. */
  async viewOf(cart: CartRecord): Promise<CartView> {
    return this.#view(cart, false);
  }

  /** Whether the cart the key proves is being paid for. */
  async isLocked(key: CartKey): Promise<boolean> {
    const found = await this.#find(key, false);
    return found.ok && found.value.status === 'locked';
  }

  /**
   * The cart as the checkout takes it (P4-WP7), whatever its status; its row stays locked until
   * the open unit ends. In a unit of its own it only reads.
   */
  async review(key: CartKey): Promise<Result<CartView, AppError>> {
    const found = await this.#find(key, true);
    return found.ok ? ok(await this.#view(found.value, false)) : found;
  }

  /** Changes the note, the attributes, and the checkout's contact and addresses. */
  async update(key: CartKey, details: CartDetails): Promise<Result<CartView, AppError>> {
    const found = await this.#findForChange(key);
    if (!found.ok) return found;
    const cart = found.value;
    const shipping = details.shippingAddress
      ? checkedAddress(details.shippingAddress, 'shippingAddress')
      : null;
    const billing = details.billingAddress
      ? checkedAddress(details.billingAddress, 'billingAddress')
      : null;
    const issues = [...(shipping?.issues ?? []), ...(billing?.issues ?? [])];
    if (issues.length > 0) return err(validationError(issues));
    const now = this.#deps.clock.now();
    const starts = details.email !== undefined && cart.checkoutStartedAt === null;
    if (starts) await this.#deps.events.checkoutStarted(cart.id, now);
    return ok(
      await this.#changed(cart, {
        ...details,
        ...(shipping === null ? {} : { shippingAddress: shipping.address }),
        ...(billing === null ? {} : { billingAddress: billing.address }),
        ...(starts ? { checkoutStartedAt: now } : {}),
      }),
    );
  }

  /** Chooses one of the rates the cart is offered now. */
  async selectShippingRate(key: CartKey, code: string): Promise<Result<CartView, AppError>> {
    const found = await this.#findForChange(key);
    if (!found.ok) return found;
    const { shipping } = await this.#view(found.value, false);
    if (shipping.kind !== 'rates' || !shipping.rates.some((rate) => rate.code === code)) {
      return err(
        validationError([
          { path: 'code', code: 'not_offered', message: 'This shipping rate is not offered.' },
        ]),
      );
    }
    return ok(await this.#changed(found.value, { shippingRateCode: code }));
  }

  /** Adds a line, or the quantity to the line of the same variant and properties. */
  async addLine(key: CartKey, input: LineInput): Promise<Result<CartView, AppError>> {
    const found = await this.#findToFill(key);
    if (!found.ok) return found;
    const repository = this.#deps.carts();
    const lines = await repository.lines(found.value.id);
    const existing = matchingLine(lines, input.variantId, input.properties);
    const now = this.#deps.clock.now();
    if (existing === undefined) {
      const count = checkLineCount(lines.length);
      if (!count.ok) return count;
      const checked = await this.#checkGrowth(
        lines,
        input.variantId,
        input.quantity,
        'variantId',
        new Set(),
      );
      if (!checked.ok) return checked;
      const position = lines.reduce((last, line) => Math.max(last, line.position + 1), 0);
      await repository.insertLine(
        found.value.id,
        this.#newLine(input, checked.value, position),
        now,
      );
    } else {
      const quantity = existing.quantity + input.quantity;
      const checked = await this.#checkGrowth(
        lines,
        input.variantId,
        quantity,
        'quantity',
        new Set([existing.id]),
      );
      if (!checked.ok) return checked;
      await repository.updateLine(existing.id, { quantity }, now);
    }
    return ok(await this.#changed(found.value));
  }

  /**
   * Changes a line's quantity or properties. A larger quantity is checked as an added line is; a
   * smaller one is always accepted. Properties that match another line of the same variant merge
   * the two.
   */
  async updateLine(
    key: CartKey,
    lineId: Uuid,
    change: { readonly quantity?: number; readonly properties?: readonly CartProperty[] },
  ): Promise<Result<CartView, AppError>> {
    const found = await this.#findToFill(key);
    if (!found.ok) return found;
    const repository = this.#deps.carts();
    const lines = await repository.lines(found.value.id);
    const line = lines.find(({ id }) => id === lineId);
    if (line === undefined) return err(LINE_NOT_FOUND);
    const quantity = change.quantity ?? line.quantity;
    const properties = change.properties ?? line.properties;
    const others = lines.filter(({ id }) => id !== lineId);
    const twin =
      change.properties === undefined
        ? undefined
        : matchingLine(others, line.variantId, properties);
    const total = quantity + (twin?.quantity ?? 0);
    if (twin !== undefined || quantity > line.quantity) {
      const merged = new Set(twin === undefined ? [lineId] : [lineId, twin.id]);
      const checked = await this.#checkGrowth(lines, line.variantId, total, 'quantity', merged);
      if (!checked.ok) return checked;
    }
    const now = this.#deps.clock.now();
    if (twin === undefined) {
      await repository.updateLine(lineId, { quantity, properties }, now);
    } else {
      await repository.updateLine(twin.id, { quantity: total }, now);
      await repository.deleteLine(lineId);
    }
    return ok(await this.#changed(found.value));
  }

  async removeLine(key: CartKey, lineId: Uuid): Promise<Result<CartView, AppError>> {
    const found = await this.#findToFill(key);
    if (!found.ok) return found;
    const repository = this.#deps.carts();
    const lines = await repository.lines(found.value.id);
    if (!lines.some(({ id }) => id === lineId)) return err(LINE_NOT_FOUND);
    await repository.deleteLine(lineId);
    return ok(await this.#changed(found.value));
  }

  /**
   * Applies a discount code, in the place of the one the cart has (commerce flows §9: one per
   * cart). One that does not apply is refused with its reason, and so is one that would cost the
   * shopper more, because it does not combine with a better automatic discount. The cart then keeps
   * what it has.
   */
  async applyDiscountCode(key: CartKey, code: string): Promise<Result<CartView, AppError>> {
    const found = await this.#findToFill(key);
    if (!found.ok) return found;
    const live = await this.#live(found.value, await this.#deps.carts().lines(found.value.id));
    const checked = await this.#deps.discounts.check(code, this.#basket(found.value, live));
    if (!checked.ok) return checked;
    const discountCodes = [checked.value];
    if (await this.#costsMore(found.value, discountCodes)) {
      return err(refusalError({ reason: 'better_discount' }));
    }
    return ok(await this.#changed(found.value, { discountCodes }));
  }

  /** Whether the cart costs more with the codes than with the automatic discounts alone. */
  async #costsMore(cart: CartRecord, discountCodes: readonly string[]): Promise<boolean> {
    const without = await this.#view({ ...cart, discountCodes: [] }, false);
    if (without.discounts.length === 0) return false;
    const view = await this.#view({ ...cart, discountCodes }, false);
    // What free shipping is worth is not known before a rate is chosen.
    const isKnown = view.shippingRate !== null || !view.requiresShipping;
    const isShipping = view.discounts.some(
      ({ kind, refusal }) => kind === 'free_shipping' && refusal === null,
    );
    return (isKnown || !isShipping) && view.totals.total.amount > without.totals.total.amount;
  }

  /** Removes a code, in any case; one the cart does not have is already removed. */
  async removeDiscountCode(key: CartKey, code: string): Promise<Result<CartView, AppError>> {
    const found = await this.#findToFill(key);
    if (!found.ok) return found;
    const removed = code.toLowerCase();
    const discountCodes = found.value.discountCodes.filter((own) => own.toLowerCase() !== removed);
    return ok(await this.#changed(found.value, { discountCodes }));
  }
}
