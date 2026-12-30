// The Storefront API's checkout routes (P4.7.1–P4.7.3; API design §10.3). They ask payment providers,
// so no unit of work spans a request: the use cases open their own.
import { Controller, Headers, Inject } from '@nestjs/common';
import {
  CART_TOKEN_HEADER,
  CART_TOKEN_PATTERN,
  completeCheckout,
  createPaymentSession,
  listCheckoutPaymentMethods,
  PAYMENT_SESSION_PARAMETER,
  type RouteInput,
  type RouteReplyBody,
} from '@sb/contracts';
import {
  type AppError,
  appError,
  decodeTypeId,
  encodeTypeId,
  err,
  ID_PREFIXES,
  type IdPrefix,
  type Money,
  notFoundError,
  ok,
  parseMoney,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import { ContractInput, CurrentStorefront, Endpoint } from '../../../runtime/http/endpoint.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StorefrontCaller } from '../../../runtime/tenant/storefront-context.ts';
import type { CartKey } from '../../cart/index.ts';
import type { PlacedOrder } from '../../orders/index.ts';
import { Checkout } from '../application/checkout.ts';

type Completion = RouteReplyBody<typeof completeCheckout, 200>;

function uuidOf(prefix: IdPrefix, value: string, entity: string): Uuid {
  const decoded = decodeTypeId(prefix, value);
  if (!decoded.ok) throw new AppErrorException(notFoundError(entity));
  return decoded.value;
}

function keyOf(cartId: string, token: string | undefined): CartKey {
  // A token of the wrong shape proves nothing, as a wrong one.
  if (token === undefined || !CART_TOKEN_PATTERN.test(token)) {
    throw new AppErrorException(notFoundError('Cart'));
  }
  return { cartId: uuidOf(ID_PREFIXES.cart, cartId, 'Cart'), token };
}

function totalOf(
  expected: { readonly amount: number; readonly currency: string } | undefined,
): Result<Money | null, AppError> {
  if (expected === undefined) return ok(null);
  const parsed = parseMoney(expected.amount, expected.currency);
  return parsed.ok
    ? parsed
    : err(
        validationError([
          { path: 'expectedTotal', code: 'invalid', message: 'This is not an amount of money.' },
        ]),
      );
}

function completed({ id, name, statusToken }: PlacedOrder): Completion {
  return {
    status: 'completed',
    order: { id: encodeTypeId(ID_PREFIXES.order, id), name, statusToken },
  };
}

@Controller()
export class CheckoutController {
  readonly #checkout: Checkout;

  constructor(@Inject(Checkout) checkout: Checkout) {
    this.#checkout = checkout;
  }

  @Endpoint(listCheckoutPaymentMethods)
  async methods(
    @CurrentStorefront() { context }: StorefrontCaller,
    @ContractInput() { params }: RouteInput<typeof listCheckoutPaymentMethods>,
    @Headers(CART_TOKEN_HEADER) token: string | undefined,
  ): Promise<RouteReplyBody<typeof listCheckoutPaymentMethods, 200>> {
    const { required, methods } = orProblem(
      await this.#checkout.methods(context, keyOf(params.cartId, token)),
    );
    return {
      required,
      data: methods.map(({ id, displayName, manual, instructions, mode }) => ({
        id: encodeTypeId(ID_PREFIXES.paymentProvider, id),
        name: displayName,
        flow: manual ? 'manual' : 'redirect',
        instructions,
        test: mode === 'test',
      })),
    };
  }

  @Endpoint(createPaymentSession)
  async start(
    @CurrentStorefront() { context, ownOrigins, profile }: StorefrontCaller,
    @ContractInput() { params, body }: RouteInput<typeof createPaymentSession>,
    @Headers(CART_TOKEN_HEADER) token: string | undefined,
  ): Promise<RouteReplyBody<typeof createPaymentSession, 201>> {
    const key = keyOf(params.cartId, token);
    // A provider sends the shopper there, with the store's name on its page.
    const returnUrl = new URL(body.returnUrl);
    if (returnUrl.hostname !== profile.primaryDomain && !ownOrigins.includes(returnUrl.origin)) {
      throw new AppErrorException(
        validationError([
          {
            path: 'returnUrl',
            code: 'foreign_host',
            message:
              'The return address must be on the store’s own domain, or on a site the publishable key names.',
          },
        ]),
      );
    }
    const session = orProblem(
      await this.#checkout.start(context, {
        key,
        methodId: uuidOf(ID_PREFIXES.paymentProvider, body.paymentMethodId, 'Payment method'),
        termsAccepted: body.termsAccepted,
        expectedTotal: orProblem(totalOf(body.expectedTotal)),
        locale: profile.defaultLocale,
        storeName: profile.name,
        returnUrlOf: (paymentSessionId) => {
          const url = new URL(returnUrl);
          url.searchParams.set(PAYMENT_SESSION_PARAMETER, paymentSessionId);
          return url.toString();
        },
      }),
    );
    return {
      id: encodeTypeId(ID_PREFIXES.paymentSession, session.id),
      status: session.status,
      amount: { amount: session.amount.amount, currency: session.amount.currency },
      redirectUrl: session.status === 'requires_action' ? session.redirectUrl : null,
      expiresAt: session.expiresAt.toISOString(),
    };
  }

  @Endpoint(completeCheckout)
  async complete(
    @CurrentStorefront() { context, profile }: StorefrontCaller,
    @ContractInput() { params, body }: RouteInput<typeof completeCheckout>,
    @Headers(CART_TOKEN_HEADER) token: string | undefined,
  ): Promise<Completion> {
    const key = keyOf(params.cartId, token);
    if (body.paymentSessionId === undefined) {
      const order = await this.#checkout.completeUnpaid(context, {
        key,
        methodId:
          body.paymentMethodId === undefined
            ? null
            : uuidOf(ID_PREFIXES.paymentProvider, body.paymentMethodId, 'Payment method'),
        termsAccepted: body.termsAccepted,
        expectedTotal: orProblem(totalOf(body.expectedTotal)),
        locale: profile.defaultLocale,
        storeName: profile.name,
      });
      return completed(orProblem(order));
    }
    const settled = orProblem(
      await this.#checkout.completePaid(context, key, {
        paymentSessionId: uuidOf(
          ID_PREFIXES.paymentSession,
          body.paymentSessionId,
          'Payment session',
        ),
        returned: new URLSearchParams(body.returnQuery),
      }),
    );
    switch (settled.kind) {
      case 'pending':
        return { status: 'pending', order: null };
      case 'order':
        return completed(settled.order);
      case 'failed':
        throw new AppErrorException(
          appError('payment_failed', 'The payment did not go through.', {
            meta: { providerCode: settled.reason },
          }),
        );
    }
  }
}
