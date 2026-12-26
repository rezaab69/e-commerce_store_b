// The newsletter sign-up of the Storefront API (API design §10.3; CNT-006), limited by address and store.
import { Controller, Headers, Inject, Ip } from '@nestjs/common';
import { type RouteInput, SHOPPER_IP_HEADER, subscribeToNewsletter } from '@sb/contracts';

import { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { ContractInput, CurrentStorefront, Endpoint } from '../../../runtime/http/endpoint.ts';
import { limitForm, shopperAddress } from '../../../runtime/http/form-limits.ts';
import type { RateLimiter } from '../../../runtime/http/rate-limit.ts';
import type { StorefrontCaller } from '../../../runtime/tenant/storefront-context.ts';
import { RATE_LIMITER } from '../../../runtime/tokens.ts';
import { NewsletterSignUp } from '../application/newsletter.ts';

@Controller()
export class NewsletterController {
  readonly #units: UnitOfWork;
  readonly #signUp: NewsletterSignUp;
  readonly #limiter: RateLimiter;

  constructor(
    @Inject(UnitOfWork) units: UnitOfWork,
    @Inject(NewsletterSignUp) signUp: NewsletterSignUp,
    @Inject(RATE_LIMITER) limiter: RateLimiter,
  ) {
    this.#units = units;
    this.#signUp = signUp;
    this.#limiter = limiter;
  }

  @Endpoint(subscribeToNewsletter)
  async subscribeToNewsletter(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { body }: RouteInput<typeof subscribeToNewsletter>,
    @Ip() clientIp: string,
    @Headers(SHOPPER_IP_HEADER) named: string | undefined,
  ): Promise<void> {
    const { context, profile } = caller;
    const ip = shopperAddress(caller, clientIp, named);
    await limitForm(this.#limiter, 'newsletter', context.storeId, ip);
    await this.#units.run(context, () => this.#signUp.execute(body.email, profile.defaultLocale));
  }
}
