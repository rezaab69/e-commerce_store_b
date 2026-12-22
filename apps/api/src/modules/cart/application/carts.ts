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
} from '@sb/core';

import type { Basket, EvaluatedCode } from '../../discounts/index.ts';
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
} from '../domain/cart.ts';
import { type LineAmounts, priceCart, type PricedCart } from './pricing.ts';
import type { CartDependencies, CartRecord, CartVariant } from './ports.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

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
  EvaluatedCode,
  'code' | 'title' | 'kind' | 'refusal'
> {
  /** What it takes off. */
  readonly amount: Money;
}

export interface CartView {
  readonly cart: CartRecord;
  readonly lines: readonly CartLineView[];
  readonly totals: PricedCart['totals'];
  /** The cart's codes, those that do not apply included. */
  readonly discounts: readonly CartDiscountView[];
  readonly notices: readonly CartNotice[];
}

/** Who asks for a cart: its identifier and the token that proves it. */
export interface CartKey {
  readonly cartId: Uuid;
  readonly token: string;
}

export class CartUseCases {
  readonly #deps: CartDependencies;

  constructor(deps: CartDependencies) {
    this.#deps = deps;
  }

  #expiry(now: Date): Date {
    return new Date(now.getTime() + this.#deps.lifetimeDays * DAY_MS);
  }

  /** The cart the key proves, if it is still there; any other answers `not_found`, all alike. */
  async #find(key: CartKey, lock: boolean): Promise<Result<CartRecord, AppError>> {
    const cart = await this.#deps.carts().find(key.cartId, { lock });
    if (
      cart === null ||
      !this.#deps.tokens.matches(key.token, cart.tokenHash) ||
      cart.status === 'expired' ||
      cart.expiresAt.getTime() <= this.#deps.clock.now().getTime()
    ) {
      return err(CART_NOT_FOUND);
    }
    return ok(cart);
  }

  /** The cart, locked, if it may change: a completed cart may not, nor yet a locked one. */
  async #findForChange(key: CartKey): Promise<Result<CartRecord, AppError>> {
    const found = await this.#find(key, true);
    if (!found.ok) return found;
    if (found.value.status === 'completed') {
      return err(appError('conflict', 'This cart has been checked out and can no longer change.'));
    }
    if (found.value.status === 'locked') {
      // Until payment sessions exist (P4-WP6), nothing locks a cart; P4-WP7 replaces this refusal
      // with the cancellation of the open session (commerce flows §3).
      return err(appError('cart_locked', 'This cart is being paid for and cannot change.'));
    }
    return found;
  }

  async #live(lines: readonly CartLineRecord[]): Promise<readonly LiveLine[]> {
    const ids = [...new Set(lines.map(({ variantId }) => variantId))];
    const [variants, stock] = await Promise.all([
      this.#deps.catalog.cartVariants(ids),
      this.#deps.stock.stockOf(ids),
    ]);
    // The units of a variant across its lines count together against its stock.
    const units = new Map<Uuid, number>();
    for (const { variantId, quantity } of lines) {
      units.set(variantId, (units.get(variantId) ?? 0) + quantity);
    }
    return lines.map((line) => {
      const variant = variants.get(line.variantId);
      const level = stock.get(line.variantId);
      const shared =
        level?.limited !== true
          ? level
          : {
              ...level,
              available: Math.max(
                0,
                level.available - ((units.get(line.variantId) ?? 0) - line.quantity),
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
    const live = await this.#live(lines);
    const { notices, seen } = noticesOf(live);
    if (seen.length > 0 && write) await repository.saveSeen(seen, this.#deps.clock.now());
    const basket = this.#basket(cart, live);
    const codes =
      cart.discountCodes.length === 0
        ? []
        : await this.#deps.discounts.evaluate(cart.discountCodes, basket);
    const priced = priceCart(
      basket.currency,
      live,
      await this.#deps.taxes.beforeDestination(),
      codes.flatMap(({ pricing }) => pricing ?? []),
    );
    return {
      unseen: !write && seen.length > 0,
      cart,
      lines: live.map(({ line, variant, availability }) => {
        const amounts = priced.lines.get(line.id);
        // priceCart answers every line it was given.
        if (amounts === undefined) throw new Error(`Line ${line.id} was not priced`);
        return { line, variant: variant as CartVariant | undefined, availability, amounts };
      }),
      totals: priced.totals,
      discounts: codes.map(({ code, title, kind, pricing, refusal }) => ({
        code,
        title,
        kind,
        refusal,
        amount:
          priced.totals.discounts.find(({ id }) => id === pricing?.id)?.amount ??
          money(0, basket.currency),
      })),
      notices,
    };
  }

  /** The cart after a change: its version and expiry moved on, then seen as it is now. */
  async #changed(
    cart: CartRecord,
    change: Partial<
      Pick<CartRecord, 'note' | 'attributes' | 'tokenHash' | 'discountCodes'> & {
        readonly customerId: Uuid;
      }
    > | null = null,
  ): Promise<CartView> {
    const now = this.#deps.clock.now();
    const next: CartRecord = {
      ...cart,
      ...(change ?? {}),
      version: cart.version + 1,
      expiresAt: this.#expiry(now),
      updatedAt: now,
    };
    await this.#deps.carts().updateCart(cart.id, {
      ...(change ?? {}),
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
      status: 'active',
      currencyCode: input.currencyCode,
      discountCodes: [],
      note: input.note,
      attributes: input.attributes,
      version: 1,
      expiresAt: this.#expiry(now),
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
          (cart.customerId === null &&
            device !== null &&
            this.#deps.tokens.matches(device.token, cart.tokenHash))),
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
    const stale = found.value.expiresAt.getTime() < this.#expiry(now).getTime() - DAY_MS;
    const { unseen, ...view } = await this.#view(found.value, false);
    if (!stale && !unseen) return ok(view);
    // Something to keep: read again under the lock, so that a concurrent change is not undone.
    const locked = await this.#find(key, true);
    if (!locked.ok) return locked;
    if (stale) {
      const expiresAt = this.#expiry(now);
      await this.#deps.carts().touch(locked.value.id, expiresAt);
      return ok(await this.#view({ ...locked.value, expiresAt }, true));
    }
    return ok(await this.#view(locked.value, true));
  }

  async update(
    key: CartKey,
    change: { readonly note?: string | null; readonly attributes?: readonly CartProperty[] },
  ): Promise<Result<CartView, AppError>> {
    const found = await this.#findForChange(key);
    if (!found.ok) return found;
    return ok(
      await this.#changed(found.value, {
        note: change.note === undefined ? found.value.note : change.note,
        attributes: change.attributes ?? found.value.attributes,
      }),
    );
  }

  /** Adds a line, or the quantity to the line of the same variant and properties. */
  async addLine(key: CartKey, input: LineInput): Promise<Result<CartView, AppError>> {
    const found = await this.#findForChange(key);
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
    const found = await this.#findForChange(key);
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
    const found = await this.#findForChange(key);
    if (!found.ok) return found;
    const repository = this.#deps.carts();
    const lines = await repository.lines(found.value.id);
    if (!lines.some(({ id }) => id === lineId)) return err(LINE_NOT_FOUND);
    await repository.deleteLine(lineId);
    return ok(await this.#changed(found.value));
  }

  /**
   * Applies a discount code, in the place of the one the cart has (commerce flows §9: one per
   * cart). One that does not apply is refused with its reason, and the cart keeps what it has.
   */
  async applyDiscountCode(key: CartKey, code: string): Promise<Result<CartView, AppError>> {
    const found = await this.#findForChange(key);
    if (!found.ok) return found;
    const live = await this.#live(await this.#deps.carts().lines(found.value.id));
    const checked = await this.#deps.discounts.check(code, this.#basket(found.value, live));
    if (!checked.ok) return checked;
    return ok(await this.#changed(found.value, { discountCodes: [checked.value] }));
  }

  /** Removes a code, in any case; one the cart does not have is already removed. */
  async removeDiscountCode(key: CartKey, code: string): Promise<Result<CartView, AppError>> {
    const found = await this.#findForChange(key);
    if (!found.ok) return found;
    const removed = code.toLowerCase();
    const discountCodes = found.value.discountCodes.filter((own) => own.toLowerCase() !== removed);
    return ok(await this.#changed(found.value, { discountCodes }));
  }
}
