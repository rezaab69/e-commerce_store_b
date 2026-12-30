// The shop without its pages: the catalog, one cart kept in the browser, and the checkout, all over
// the Storefront API with a publishable key. It knows nothing of React, so it can go under any other
// framework. Amounts, discounts, shipping and tax come from the API; nothing is added up here.
import {
  type Cart,
  type CheckoutAddressInput,
  type CheckoutPaymentMethod,
  type CheckoutPaymentMethods,
  type Money,
  type ShippingOffer,
  StoreApiError,
  type StorefrontClient,
  type StorefrontOrder,
  type StorefrontProduct,
  type StorefrontProductList,
  type StorefrontStore,
} from '@sb/sdk/storefront';

const CART_KEY = 'shop.cart';

/** The name of the parameter that a payment's return address gains. */
const PAYMENT_PARAMETER = 'payment';

/** A payment without an outcome yet is asked about again, so often and after so long. */
const PENDING_TRIES = 10;
const PENDING_WAIT_MS = 2_000;

/** `localStorage`, or anything like it. */
export type Kept = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

interface CartKey {
  readonly id: string;
  /** Proves the cart; the API answers it once. */
  readonly token: string;
}

export interface Contact {
  readonly email: string;
  readonly address: CheckoutAddressInput;
}

export interface Payment {
  readonly method: CheckoutPaymentMethod | null;
  /** What the shopper saw: the API refuses when it is another amount by now. */
  readonly total: Money;
  readonly termsAccepted: boolean;
  /** Of this site, where the provider sends the shopper back to. */
  readonly returnUrl: string;
}

/** What comes after “Pay”: the order, by the token of its page, or the provider's own page. */
export type Paid =
  | { readonly kind: 'order'; readonly token: string }
  | { readonly kind: 'redirect'; readonly url: string };

export class Shop {
  readonly #client: StorefrontClient;
  readonly #kept: Kept;
  readonly #wait: (ms: number) => Promise<void>;

  constructor(
    client: StorefrontClient,
    kept: Kept,
    wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  ) {
    this.#client = client;
    this.#kept = kept;
    this.#wait = wait;
  }

  store(): Promise<StorefrontStore> {
    return this.#client.getStorefrontStore();
  }

  products(cursor?: string): Promise<StorefrontProductList> {
    return this.#client.listStorefrontProducts({
      query: { limit: 24, ...(cursor === undefined ? {} : { cursor }) },
    });
  }

  product(handle: string): Promise<StorefrontProduct> {
    return this.#client.getStorefrontProduct({ params: { productHandle: handle } });
  }

  /** The cart of this browser; `null` without one, or when it was ordered or is gone. */
  async cart(): Promise<Cart | null> {
    const key = this.#key();
    if (key === null) return null;
    try {
      const cart = await this.#client.getCart({
        params: { cartId: key.id },
        cartToken: key.token,
      });
      if (cart.status !== 'completed') return cart;
    } catch (error) {
      if (!(error instanceof StoreApiError) || error.status !== 404) throw error;
    }
    this.#kept.removeItem(CART_KEY);
    return null;
  }

  async add(variantId: string, quantity = 1): Promise<Cart> {
    const there = await this.cart();
    if (there !== null) {
      return this.#client.addCartLine({ ...this.#request(), body: { variantId, quantity } });
    }
    const { token, ...cart } = await this.#client.createCart({
      body: { lines: [{ variantId, quantity }] },
    });
    this.#kept.setItem(CART_KEY, JSON.stringify({ id: cart.id, token } satisfies CartKey));
    return cart;
  }

  /** None at all takes the line out. */
  setQuantity(lineId: string, quantity: number): Promise<Cart> {
    const { cartToken, params } = this.#request();
    const request = { cartToken, params: { ...params, lineId } };
    return quantity > 0
      ? this.#client.updateCartLine({ ...request, body: { quantity } })
      : this.#client.removeCartLine(request);
  }

  setContact({ address, email }: Contact): Promise<Cart> {
    return this.#client.updateCart({
      ...this.#request(),
      body: { email, shippingAddress: address },
    });
  }

  shipping(): Promise<ShippingOffer> {
    return this.#client.listCartShippingRates(this.#request());
  }

  /** Answers the cart with its final totals. */
  chooseShipping(code: string): Promise<Cart> {
    return this.#client.selectCartShippingRate({ ...this.#request(), body: { code } });
  }

  paymentMethods(): Promise<CheckoutPaymentMethods> {
    return this.#client.listCheckoutPaymentMethods(this.#request());
  }

  async pay({ method, returnUrl, termsAccepted, total }: Payment): Promise<Paid> {
    const agreed = { termsAccepted, expectedTotal: total };
    if (method?.flow === 'redirect') {
      const { redirectUrl } = await this.#client.createPaymentSession({
        ...this.#request(),
        body: { ...agreed, paymentMethodId: method.id, returnUrl },
      });
      if (redirectUrl !== null) return { kind: 'redirect', url: redirectUrl };
      throw new Error('This payment is over. Try again.');
    }
    const { order } = await this.#client.completeCheckout({
      ...this.#request(),
      body: { ...agreed, ...(method === null ? {} : { paymentMethodId: method.id }) },
    });
    if (order === null) throw new Error('The order was not made.');
    return { kind: 'order', token: this.#ordered(order.statusToken) };
  }

  /**
   * The shopper is back from the provider, at the return address with this query. The API asks the
   * provider what happened: nothing in the address proves a payment. `null` while it does not know
   * yet; the order is then made without this browser, and its email has the link.
   */
  async finish(query: string): Promise<string | null> {
    const paymentSessionId = new URLSearchParams(query).get(PAYMENT_PARAMETER);
    if (paymentSessionId === null) throw new Error('This address is of no payment.');
    for (let tried = 0; tried < PENDING_TRIES; tried += 1) {
      if (tried > 0) await this.#wait(PENDING_WAIT_MS);
      const { order } = await this.#client.completeCheckout({
        ...this.#request(),
        body: { paymentSessionId, returnQuery: query.replace(/^\?/, '') },
      });
      if (order !== null) return this.#ordered(order.statusToken);
    }
    return null;
  }

  order(token: string): Promise<StorefrontOrder> {
    return this.#client.getStorefrontOrder({ params: { orderToken: token } });
  }

  #ordered(token: string): string {
    this.#kept.removeItem(CART_KEY);
    return token;
  }

  #request() {
    const key = this.#key();
    if (key === null) throw new Error('There is no cart yet.');
    return { params: { cartId: key.id }, cartToken: key.token };
  }

  #key(): CartKey | null {
    try {
      const kept: unknown = JSON.parse(this.#kept.getItem(CART_KEY) ?? 'null');
      if (typeof kept !== 'object' || kept === null) return null;
      const { id, token } = kept as Partial<CartKey>;
      return typeof id === 'string' && typeof token === 'string' ? { id, token } : null;
    } catch {
      return null;
    }
  }
}
