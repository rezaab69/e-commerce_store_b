// The Storefront API's sign-in and account of a shopper (P4-WP3; API design §10.3; security §5.2).
// The interceptor has admitted the request to the store of its credential; each route opens one
// unit of work of that store, in which the session is checked and the answer read. A refused code
// ends the request only after its unit has committed, so that the attempt stays counted.
import { isIP } from 'node:net';

import { Controller, Headers, Inject, Ip } from '@nestjs/common';
import {
  createOwnAddress,
  CUSTOMER_TOKEN_HEADER,
  deleteOwnAddress,
  getCustomerProfile,
  listOwnAddresses,
  requestCustomerCode,
  type RouteInput,
  type RouteReplyBody,
  SHOPPER_IP_HEADER,
  signOutCustomer,
  updateCustomerProfile,
  updateOwnAddress,
  verifyCustomerCode,
} from '@sb/contracts';
import { type AppError, appError, type Result, type Uuid } from '@sb/core';

import { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { ContractInput, CurrentStorefront, Endpoint } from '../../../runtime/http/endpoint.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StorefrontCaller } from '../../../runtime/tenant/storefront-context.ts';
import { CustomerUseCases } from '../application/customers.ts';
import type { AttemptRule, CustomerRecord, SignInLimiter } from '../application/ports.ts';
import { SignInUseCases } from '../application/sign-in.ts';
import { SIGN_IN_LIMITER } from '../customers.tokens.ts';
import { SIGN_IN_LIMITS } from '../domain/sign-in.ts';
import { normalizeEmail } from '../domain/customer.ts';
import { definedFields } from './defined-fields.ts';
import { type AddressBody, addressBody, type ProfileBody, profileBody } from './customer-bodies.ts';
import { addressUuid } from './customers.controller.ts';
import { ShopperSessions } from './shopper-sessions.ts';

/** Kept of a browser's name, which has no length of its own. */
const USER_AGENT_MAX = 500;

/**
 * The shopper's address: the one the storefront server names, or that of a headless client. `null`
 * when the storefront server names none: its own is that of every shopper.
 */
function shopperIp(
  { context }: StorefrontCaller,
  clientIp: string,
  named: string | undefined,
): string | null {
  const firstParty = context.actor.kind === 'storefront' && context.actor.client === 'first_party';
  const ip = firstParty ? (named ?? '') : clientIp;
  return isIP(ip) === 0 ? null : ip;
}

@Controller()
export class ShopperAccountController {
  readonly #units: UnitOfWork;
  readonly #customers: CustomerUseCases;
  readonly #signIn: SignInUseCases;
  readonly #sessions: ShopperSessions;
  readonly #limiter: SignInLimiter;

  constructor(
    @Inject(UnitOfWork) units: UnitOfWork,
    @Inject(CustomerUseCases) customers: CustomerUseCases,
    @Inject(SignInUseCases) signIn: SignInUseCases,
    @Inject(ShopperSessions) sessions: ShopperSessions,
    @Inject(SIGN_IN_LIMITER) limiter: SignInLimiter,
  ) {
    this.#units = units;
    this.#customers = customers;
    this.#signIn = signIn;
    this.#sessions = sessions;
    this.#limiter = limiter;
  }

  async #limit(subject: Parameters<SignInLimiter['hit']>[0], rule: AttemptRule): Promise<void> {
    const retryAfterSeconds = await this.#limiter.hit(subject, rule);
    if (retryAfterSeconds === null) return;
    throw new AppErrorException(
      appError('rate_limited', 'Too many attempts. Wait before trying again.', {
        meta: { retryAfterSeconds },
      }),
    );
  }

  /** Runs `use` for the signed-in customer, in a unit of work of the store. */
  #asCustomer<T>(
    { context }: StorefrontCaller,
    token: string | undefined,
    use: (customer: CustomerRecord) => Promise<Result<T, AppError>>,
  ): Promise<T> {
    return this.#units.run(context, async () =>
      orProblem(await use(orProblem(await this.#sessions.customerOf(token)))),
    );
  }

  @Endpoint(requestCustomerCode)
  async requestCode(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { body }: RouteInput<typeof requestCustomerCode>,
    @Ip() clientIp: string,
    @Headers(SHOPPER_IP_HEADER) named: string | undefined,
  ): Promise<void> {
    const ip = shopperIp(caller, clientIp, named);
    if (ip !== null) {
      await this.#limit(
        { action: 'request', scope: 'ip', value: ip },
        SIGN_IN_LIMITS.requestsPerIp,
      );
    }
    await this.#limit(
      {
        action: 'request',
        scope: 'email',
        value: `${caller.context.storeId}:${normalizeEmail(body.email)}`,
      },
      SIGN_IN_LIMITS.requestsPerEmail,
    );
    await this.#units.run(caller.context, async () => {
      orProblem(await this.#sessions.offered());
      await this.#signIn.requestCode(body.email);
    });
  }

  @Endpoint(verifyCustomerCode)
  async verify(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { body }: RouteInput<typeof verifyCustomerCode>,
    @Ip() clientIp: string,
    @Headers(SHOPPER_IP_HEADER) named: string | undefined,
    @Headers('user-agent') userAgent: string | undefined,
  ): Promise<RouteReplyBody<typeof verifyCustomerCode, 200>> {
    const ip = shopperIp(caller, clientIp, named);
    if (ip !== null) {
      await this.#limit(
        { action: 'attempt', scope: 'ip', value: ip },
        SIGN_IN_LIMITS.attemptsPerIp,
      );
    }
    const result = await this.#units.run(caller.context, async () => {
      orProblem(await this.#sessions.offered());
      return this.#signIn.verify(body, {
        ip,
        userAgent: userAgent?.slice(0, USER_AGENT_MAX) ?? null,
      });
    });
    // Committed by now, whatever the outcome.
    const { token, expiresAt, customer } = orProblem(result);
    return { token, expiresAt: expiresAt.toISOString(), customer: profileBody(customer) };
  }

  @Endpoint(signOutCustomer)
  async signOut(
    @CurrentStorefront() { context }: StorefrontCaller,
    @Headers(CUSTOMER_TOKEN_HEADER) token: string | undefined,
  ): Promise<void> {
    // nosemgrep: ajinabraham.njsscan.crypto.timing_attack_node.node_timing_attack -- asks whether a token was sent, not which
    if (token === undefined) {
      throw new AppErrorException(appError('unauthenticated', 'No session was named.'));
    }
    await this.#units.run(context, () => this.#signIn.signOut(token));
  }

  @Endpoint(getCustomerProfile)
  async profile(
    @CurrentStorefront() caller: StorefrontCaller,
    @Headers(CUSTOMER_TOKEN_HEADER) token: string | undefined,
  ): Promise<ProfileBody> {
    return this.#units.run(caller.context, async () =>
      profileBody(orProblem(await this.#sessions.customerOf(token))),
    );
  }

  @Endpoint(updateCustomerProfile)
  async updateProfile(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { body }: RouteInput<typeof updateCustomerProfile>,
    @Headers(CUSTOMER_TOKEN_HEADER) token: string | undefined,
  ): Promise<ProfileBody> {
    return profileBody(
      await this.#asCustomer(caller, token, ({ id }) =>
        this.#customers.updateProfile(id, definedFields(body)),
      ),
    );
  }

  @Endpoint(listOwnAddresses)
  async addresses(
    @CurrentStorefront() caller: StorefrontCaller,
    @Headers(CUSTOMER_TOKEN_HEADER) token: string | undefined,
  ): Promise<RouteReplyBody<typeof listOwnAddresses, 200>> {
    return this.#units.run(caller.context, async () => {
      const { id } = orProblem(await this.#sessions.customerOf(token));
      return { data: (await this.#customers.addresses(id)).map(addressBody) };
    });
  }

  @Endpoint(createOwnAddress)
  async addAddress(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { body }: RouteInput<typeof createOwnAddress>,
    @Headers(CUSTOMER_TOKEN_HEADER) token: string | undefined,
  ): Promise<AddressBody> {
    const { isDefault, ...fields } = body;
    return addressBody(
      await this.#asCustomer(caller, token, ({ id }) =>
        this.#customers.addAddress(id, fields, isDefault, 'shopper'),
      ),
    );
  }

  @Endpoint(updateOwnAddress)
  async updateAddress(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { params, body }: RouteInput<typeof updateOwnAddress>,
    @Headers(CUSTOMER_TOKEN_HEADER) token: string | undefined,
  ): Promise<AddressBody> {
    const { isDefault = false, ...fields } = body;
    const addressId: Uuid = addressUuid(params.addressId);
    return addressBody(
      await this.#asCustomer(caller, token, ({ id }) =>
        this.#customers.updateAddress(id, addressId, definedFields(fields), isDefault, 'shopper'),
      ),
    );
  }

  @Endpoint(deleteOwnAddress)
  async deleteAddress(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { params }: RouteInput<typeof deleteOwnAddress>,
    @Headers(CUSTOMER_TOKEN_HEADER) token: string | undefined,
  ): Promise<void> {
    const addressId = addressUuid(params.addressId);
    await this.#asCustomer(caller, token, ({ id }) =>
      this.#customers.deleteAddress(id, addressId, 'shopper'),
    );
  }
}
