// The contact form's route in the Storefront API (API design §10.3; CNT-006): limited by address and
// by store, then kept and announced in one unit of work of the store.
import { Controller, Headers, Inject, Ip } from '@nestjs/common';
import { type RouteInput, SHOPPER_IP_HEADER, submitContactForm } from '@sb/contracts';

import type { ApiEnv } from '../../../env.ts';
import { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { ContractInput, CurrentStorefront, Endpoint } from '../../../runtime/http/endpoint.ts';
import { limitForm, senderHash, shopperAddress } from '../../../runtime/http/form-limits.ts';
import type { RateLimiter } from '../../../runtime/http/rate-limit.ts';
import type { StorefrontCaller } from '../../../runtime/tenant/storefront-context.ts';
import { API_ENV, RATE_LIMITER } from '../../../runtime/tokens.ts';
import { ContactMessages } from '../application/contact.ts';

@Controller()
export class FormsController {
  readonly #units: UnitOfWork;
  readonly #messages: ContactMessages;
  readonly #limiter: RateLimiter;
  readonly #env: Pick<ApiEnv, 'PREVIEW_TOKEN_KEYS'>;

  constructor(
    @Inject(UnitOfWork) units: UnitOfWork,
    @Inject(ContactMessages) messages: ContactMessages,
    @Inject(RATE_LIMITER) limiter: RateLimiter,
    @Inject(API_ENV) env: ApiEnv,
  ) {
    this.#env = env;
    this.#units = units;
    this.#messages = messages;
    this.#limiter = limiter;
  }

  @Endpoint(submitContactForm)
  async submitContactForm(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { body }: RouteInput<typeof submitContactForm>,
    @Ip() clientIp: string,
    @Headers(SHOPPER_IP_HEADER) named: string | undefined,
  ): Promise<void> {
    const { storeId } = caller.context;
    const ip = shopperAddress(caller, clientIp, named);
    await limitForm(this.#limiter, 'contact', storeId, ip);
    await this.#units.run(caller.context, () =>
      this.#messages.submit(
        body,
        ip === null ? null : senderHash(this.#env.PREVIEW_TOKEN_KEYS, storeId, ip),
      ),
    );
  }
}
