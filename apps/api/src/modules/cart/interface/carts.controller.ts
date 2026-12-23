// The Storefront API's cart routes (P4-WP2; API design §10.3). The interceptor has admitted the
// request to the store of its credential, with the storefront's admission (ADR-020); each route
// opens one unit of work of that store, in which the cart, its variants, their stock and the
// lines' images are read together. A cart route other than creation names its cart in the path and
// proves it with `X-Cart-Token`: without the right token the cart does not exist.
import { Controller, Headers, Inject } from '@nestjs/common';
import {
  addCartLine,
  applyCartDiscountCode,
  CART_TOKEN_HEADER,
  CART_TOKEN_PATTERN,
  claimCart,
  createCart,
  CUSTOMER_TOKEN_HEADER,
  getCart,
  listCartShippingRates,
  removeCartDiscountCode,
  removeCartLine,
  type RouteInput,
  type RouteReplyBody,
  selectCartShippingRate,
  updateCart,
  updateCartLine,
} from '@sb/contracts';
import {
  type AppError,
  decodeTypeId,
  ID_PREFIXES,
  notFoundError,
  type Result,
  type Uuid,
} from '@sb/core';

import { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { ContractInput, CurrentStorefront, Endpoint } from '../../../runtime/http/endpoint.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StorefrontCaller } from '../../../runtime/tenant/storefront-context.ts';
import { ShopperSessions } from '../../customers/index.ts';
import { MediaAccess } from '../../media/index.ts';
import { type CartKey, CartUseCases, type CartView, type LineInput } from '../application/carts.ts';
import { CartLocks } from '../application/locks.ts';
import { cartBody, imageIdsOf, shippingOfferBody } from './cart-bodies.ts';

type CartBody = RouteReplyBody<typeof getCart, 200>;

const CART_NOT_FOUND = notFoundError('Cart');

/** A TypeID the contract has validated. */
function uuidOf(prefix: (typeof ID_PREFIXES)[keyof typeof ID_PREFIXES], value: string): Uuid {
  const decoded = decodeTypeId(prefix, value);
  if (!decoded.ok) throw new AppErrorException(notFoundError('Cart'));
  return decoded.value;
}

function lineInputOf(input: {
  readonly variantId: string;
  readonly quantity: number;
  readonly properties: readonly { readonly name: string; readonly value: string }[];
}): LineInput {
  const variantId = decodeTypeId(ID_PREFIXES.variant, input.variantId);
  // The contract has validated the TypeID.
  if (!variantId.ok) throw new Error('A variant identifier passed the contract malformed');
  return { variantId: variantId.value, quantity: input.quantity, properties: input.properties };
}

@Controller()
export class CartsController {
  readonly #carts: CartUseCases;
  readonly #locks: CartLocks;
  readonly #units: UnitOfWork;
  readonly #media: MediaAccess;
  readonly #sessions: ShopperSessions;

  constructor(
    @Inject(CartUseCases) carts: CartUseCases,
    @Inject(CartLocks) locks: CartLocks,
    @Inject(UnitOfWork) units: UnitOfWork,
    @Inject(MediaAccess) media: MediaAccess,
    @Inject(ShopperSessions) sessions: ShopperSessions,
  ) {
    this.#sessions = sessions;
    this.#carts = carts;
    this.#locks = locks;
    this.#units = units;
    this.#media = media;
  }

  /** The cart's key: a token of the wrong shape proves nothing, as a wrong one. */
  #key(cartId: string, token: string | string[] | undefined): CartKey {
    if (typeof token !== 'string' || !CART_TOKEN_PATTERN.test(token)) {
      throw new AppErrorException(CART_NOT_FOUND);
    }
    return { cartId: uuidOf(ID_PREFIXES.cart, cartId), token };
  }

  /** Runs `use` in a unit of work of the store, then answers the cart with its images. */
  async #answer(
    { context }: StorefrontCaller,
    use: () => Promise<Result<CartView, AppError>>,
  ): Promise<CartBody> {
    return this.#units.run(context, async () => {
      const view = orProblem(await use());
      const images = await this.#media.views(imageIdsOf(view));
      return cartBody(view, images);
    });
  }

  /**
   * As `#answer`, for a change. A cart being paid for gives its payment up first, which asks the
   * provider, so between two units; the change then applies to the open cart.
   */
  async #change(
    caller: StorefrontCaller,
    key: CartKey,
    use: () => Promise<Result<CartView, AppError>>,
  ): Promise<CartBody> {
    const { context } = caller;
    if (await this.#units.run(context, () => this.#carts.isLocked(key))) {
      orProblem(await this.#locks.release(context, key.cartId, { as: 'released' }));
    }
    return this.#answer(caller, use);
  }

  @Endpoint(createCart)
  async create(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { body }: RouteInput<typeof createCart>,
  ): Promise<RouteReplyBody<typeof createCart, 201>> {
    return this.#units.run(caller.context, async () => {
      const created = orProblem(
        await this.#carts.create({
          currencyCode: caller.profile.currencyCode,
          lines: body.lines.map(lineInputOf),
          note: body.note ?? null,
          attributes: body.attributes ?? [],
        }),
      );
      const images = await this.#media.views(imageIdsOf(created.view));
      return { ...cartBody(created.view, images), token: created.token };
    });
  }

  @Endpoint(claimCart)
  async claim(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { body }: RouteInput<typeof claimCart>,
    @Headers(CUSTOMER_TOKEN_HEADER) token: string | undefined,
  ): Promise<RouteReplyBody<typeof claimCart, 200>> {
    const device = body.cart === null ? null : this.#key(body.cart.id, body.cart.token);
    // A cart left at the payment comes along, open again.
    if (
      device !== null &&
      (await this.#units.run(caller.context, () => this.#carts.isLocked(device)))
    ) {
      orProblem(await this.#locks.release(caller.context, device.cartId, { as: 'released' }));
    }
    return this.#units.run(caller.context, async () => {
      const customer = orProblem(await this.#sessions.customerOf(token));
      const claimed = orProblem(await this.#carts.claim(customer.id, device));
      const images = await this.#media.views(imageIdsOf(claimed.view));
      return { ...cartBody(claimed.view, images), token: claimed.token };
    });
  }

  @Endpoint(getCart)
  get(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { params }: RouteInput<typeof getCart>,
    @Headers(CART_TOKEN_HEADER) token: string | undefined,
  ): Promise<CartBody> {
    const key = this.#key(params.cartId, token);
    return this.#answer(caller, () => this.#carts.get(key));
  }

  @Endpoint(updateCart)
  update(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { params, body }: RouteInput<typeof updateCart>,
    @Headers(CART_TOKEN_HEADER) token: string | undefined,
  ): Promise<CartBody> {
    const key = this.#key(params.cartId, token);
    return this.#change(caller, key, () =>
      this.#carts.update(key, {
        ...(body.note === undefined ? {} : { note: body.note }),
        ...(body.attributes === undefined ? {} : { attributes: body.attributes }),
        ...(body.email === undefined ? {} : { email: body.email }),
        ...(body.phone === undefined ? {} : { phone: body.phone }),
        ...(body.shippingAddress === undefined ? {} : { shippingAddress: body.shippingAddress }),
        ...(body.billingAddress === undefined ? {} : { billingAddress: body.billingAddress }),
        ...(body.marketingOptIn === undefined ? {} : { marketingOptIn: body.marketingOptIn }),
      }),
    );
  }

  @Endpoint(listCartShippingRates)
  shippingRates(
    @CurrentStorefront() { context }: StorefrontCaller,
    @ContractInput() { params }: RouteInput<typeof listCartShippingRates>,
    @Headers(CART_TOKEN_HEADER) token: string | undefined,
  ): Promise<RouteReplyBody<typeof listCartShippingRates, 200>> {
    const key = this.#key(params.cartId, token);
    return this.#units.run(context, async () =>
      shippingOfferBody(orProblem(await this.#carts.get(key))),
    );
  }

  @Endpoint(selectCartShippingRate)
  selectShippingRate(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { params, body }: RouteInput<typeof selectCartShippingRate>,
    @Headers(CART_TOKEN_HEADER) token: string | undefined,
  ): Promise<CartBody> {
    const key = this.#key(params.cartId, token);
    return this.#change(caller, key, () => this.#carts.selectShippingRate(key, body.code));
  }

  @Endpoint(addCartLine)
  addLine(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { params, body }: RouteInput<typeof addCartLine>,
    @Headers(CART_TOKEN_HEADER) token: string | undefined,
  ): Promise<CartBody> {
    const key = this.#key(params.cartId, token);
    return this.#change(caller, key, () => this.#carts.addLine(key, lineInputOf(body)));
  }

  @Endpoint(updateCartLine)
  updateLine(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { params, body }: RouteInput<typeof updateCartLine>,
    @Headers(CART_TOKEN_HEADER) token: string | undefined,
  ): Promise<CartBody> {
    const key = this.#key(params.cartId, token);
    const lineId = uuidOf(ID_PREFIXES.cartLine, params.lineId);
    return this.#change(caller, key, () =>
      this.#carts.updateLine(key, lineId, {
        ...(body.quantity === undefined ? {} : { quantity: body.quantity }),
        ...(body.properties === undefined ? {} : { properties: body.properties }),
      }),
    );
  }

  @Endpoint(removeCartLine)
  removeLine(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { params }: RouteInput<typeof removeCartLine>,
    @Headers(CART_TOKEN_HEADER) token: string | undefined,
  ): Promise<CartBody> {
    const key = this.#key(params.cartId, token);
    const lineId = uuidOf(ID_PREFIXES.cartLine, params.lineId);
    return this.#change(caller, key, () => this.#carts.removeLine(key, lineId));
  }

  @Endpoint(applyCartDiscountCode)
  applyDiscountCode(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { params, body }: RouteInput<typeof applyCartDiscountCode>,
    @Headers(CART_TOKEN_HEADER) token: string | undefined,
  ): Promise<CartBody> {
    const key = this.#key(params.cartId, token);
    return this.#change(caller, key, () => this.#carts.applyDiscountCode(key, body.code));
  }

  @Endpoint(removeCartDiscountCode)
  removeDiscountCode(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { params }: RouteInput<typeof removeCartDiscountCode>,
    @Headers(CART_TOKEN_HEADER) token: string | undefined,
  ): Promise<CartBody> {
    const key = this.#key(params.cartId, token);
    return this.#change(caller, key, () => this.#carts.removeDiscountCode(key, params.code));
  }
}
