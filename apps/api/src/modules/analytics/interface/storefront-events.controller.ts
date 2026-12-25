// What the storefront tells of a visitor (ANL-003; API design §10.3). Measuring never costs a shopper
// anything: whatever goes wrong here is logged, and the answer is the same.
import { Controller, Headers, Inject, Ip } from '@nestjs/common';
import {
  recordConsent,
  recordStorefrontEvent,
  type RouteInput,
  SHOPPER_IP_HEADER,
} from '@sb/contracts';
import { decodeTypeId, ID_PREFIXES, type IdPrefix, type Uuid } from '@sb/core';
import type { Logger } from 'pino';

import { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { ContractInput, CurrentStorefront, Endpoint } from '../../../runtime/http/endpoint.ts';
import { shopperAddress } from '../../../runtime/http/form-limits.ts';
import type { StorefrontCaller } from '../../../runtime/tenant/storefront-context.ts';
import { LOGGER } from '../../../runtime/tokens.ts';
import { ConsentRecords } from '../application/consent.ts';
import { RecordVisits } from '../application/recording.ts';

function uuidOf(prefix: IdPrefix, id: string | undefined): Uuid | null {
  if (id === undefined) return null;
  const decoded = decodeTypeId(prefix, id);
  return decoded.ok ? decoded.value : null;
}

/**
 * For a storefront behind no proxy it believes, as in development: visitors are then told apart by
 * their browsers alone.
 */
const UNNAMED = 'unnamed';

/** Longer than any browser's; the rest tells nothing more. */
const USER_AGENT_MAX = 500;

@Controller()
export class StorefrontEventsController {
  readonly #visits: RecordVisits;
  readonly #consent: ConsentRecords;
  readonly #units: UnitOfWork;
  readonly #logger: Logger;

  constructor(
    @Inject(RecordVisits) visits: RecordVisits,
    @Inject(ConsentRecords) consent: ConsentRecords,
    @Inject(UnitOfWork) units: UnitOfWork,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.#visits = visits;
    this.#consent = consent;
    this.#units = units;
    this.#logger = logger;
  }

  @Endpoint(recordStorefrontEvent)
  async record(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { body }: RouteInput<typeof recordStorefrontEvent>,
    @Ip() clientIp: string,
    @Headers(SHOPPER_IP_HEADER) named: string | undefined,
    @Headers('user-agent') agent: string | undefined,
  ): Promise<void> {
    const { context, profile, previewThemeId } = caller;
    const ip = shopperAddress(caller, clientIp, named) ?? UNNAMED;
    const userAgent = (agent ?? '').slice(0, USER_AGENT_MAX);
    // Whoever looks at a draft works for the store.
    if (previewThemeId !== null) return;
    const { type, path, referrer, campaign, productId, cartId } = body;
    const event = {
      type,
      path,
      referrer,
      campaign,
      productId: uuidOf(ID_PREFIXES.product, productId),
      cartId: uuidOf(ID_PREFIXES.cart, cartId),
    };
    const visitor = { storeId: context.storeId, host: profile.primaryDomain, ip, userAgent };
    try {
      const visit = await this.#visits.visitOf(event, visitor);
      if (visit === null) return;
      await this.#units.run(context, () => this.#visits.record(event, visit, userAgent));
    } catch (error) {
      this.#logger.warn({ event: 'analytics.not_recorded', err: error }, 'An event was not kept');
    }
  }

  /** A choice that could not be kept is an error the storefront tries again, unlike an event. */
  @Endpoint(recordConsent)
  async choose(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { body }: RouteInput<typeof recordConsent>,
    @Ip() clientIp: string,
    @Headers(SHOPPER_IP_HEADER) named: string | undefined,
    @Headers('user-agent') agent: string | undefined,
  ): Promise<void> {
    const { context, previewThemeId } = caller;
    if (previewThemeId !== null) return;
    await this.#units.run(context, () =>
      // Verified boundary: the contract checked that it is a UUID.
      this.#consent.record({ ...body, consentId: body.consentId as Uuid }),
    );
    if (body.analytics) return;
    const ip = shopperAddress(caller, clientIp, named) ?? UNNAMED;
    const userAgent = (agent ?? '').slice(0, USER_AGENT_MAX);
    try {
      await this.#visits.forget({ storeId: context.storeId, ip, userAgent });
    } catch (error) {
      // It ends by itself within half an hour, and no page view keeps it alive.
      this.#logger.warn({ event: 'analytics.not_forgotten', err: error }, 'A visit was not ended');
    }
  }
}
