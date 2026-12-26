// The door of a store that is not open yet (API design §10.3; TEN-007): a visitor gives its password
// and gets the key the storefront keeps in their browser. Few tries per address: the password is
// short, and shared.
import { Controller, Headers, Inject, Ip } from '@nestjs/common';
import {
  openStorefront,
  type RouteInput,
  type RouteReplyBody,
  SHOPPER_IP_HEADER,
} from '@sb/contracts';
import { appError } from '@sb/core';

import { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { ContractInput, CurrentStorefront, Endpoint } from '../../../runtime/http/endpoint.ts';
import { limitForm, shopperAddress } from '../../../runtime/http/form-limits.ts';
import { AppErrorException } from '../../../runtime/http/problem-filter.ts';
import type { RateLimiter } from '../../../runtime/http/rate-limit.ts';
import type { StorefrontCaller } from '../../../runtime/tenant/storefront-context.ts';
import { RATE_LIMITER } from '../../../runtime/tokens.ts';
import { StorefrontDoor } from '../../tenancy/index.ts';

@Controller()
export class StorefrontDoorController {
  readonly #units: UnitOfWork;
  readonly #door: Pick<StorefrontDoor, 'open'>;
  readonly #limiter: RateLimiter;

  constructor(
    @Inject(UnitOfWork) units: UnitOfWork,
    @Inject(StorefrontDoor) door: Pick<StorefrontDoor, 'open'>,
    @Inject(RATE_LIMITER) limiter: RateLimiter,
  ) {
    this.#units = units;
    this.#door = door;
    this.#limiter = limiter;
  }

  @Endpoint(openStorefront)
  async open(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { body }: RouteInput<typeof openStorefront>,
    @Ip() clientIp: string,
    @Headers(SHOPPER_IP_HEADER) named: string | undefined,
  ): Promise<RouteReplyBody<typeof openStorefront, 200>> {
    const { context } = caller;
    const ip = shopperAddress(caller, clientIp, named);
    await limitForm(this.#limiter, 'password', context.storeId, ip);
    const accessKey = await this.#units.run(context, () =>
      this.#door.open(context.storeId, body.password),
    );
    if (accessKey === null) {
      throw new AppErrorException(appError('forbidden', 'The password is wrong.'));
    }
    return { accessKey };
  }
}
