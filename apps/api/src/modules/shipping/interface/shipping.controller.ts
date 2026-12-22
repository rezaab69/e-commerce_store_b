// Shipping zones and rates in the Admin API (API design §10.2; FUL-001). The tenant interceptor
// admits the caller to the store, checks the route's permission and opens the store's unit of work.
import { Controller, Inject } from '@nestjs/common';
import {
  createShippingRate,
  createShippingZone,
  deleteShippingRate,
  deleteShippingZone,
  getShippingZone,
  listShippingRates,
  listShippingZones,
  type RouteInput,
  type RouteReplyBody,
  updateShippingRate,
  updateShippingZone,
} from '@sb/contracts';
import { decodeTypeId, encodeTypeId, ID_PREFIXES, notFoundError, type Uuid } from '@sb/core';
import { z } from 'zod';

import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { ContractInput, Endpoint } from '../../../runtime/http/endpoint.ts';
import { decodeCursor, pageOf } from '../../../runtime/http/pagination.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import type { ZoneFields } from '../application/ports.ts';
import { ShippingUseCases } from '../application/shipping.ts';
import type { RateFields, ShippingRate, ShippingZone } from '../domain/shipping.ts';

const LIST_POSITION = z.tuple([z.int(), z.uuid()]);
const LIST_SORT = 'position:asc';

type ZoneBody = RouteReplyBody<typeof getShippingZone, 200>;
type RateBody = RouteReplyBody<typeof updateShippingRate, 200>;

/** The UUID of a TypeID the contract has checked. */
function uuidOf(prefix: 'sz' | 'sr', id: string, what: string): Uuid {
  const decoded = decodeTypeId(prefix, id);
  if (!decoded.ok) throw new AppErrorException(notFoundError(what));
  return decoded.value;
}

const zoneUuid = (id: string) => uuidOf(ID_PREFIXES.shippingZone, id, 'Shipping zone');
const rateUuid = (id: string) => uuidOf(ID_PREFIXES.shippingRate, id, 'Shipping rate');

function rateBody({ id, zoneId, amount, ...fields }: ShippingRate): RateBody {
  return {
    id: encodeTypeId(ID_PREFIXES.shippingRate, id),
    zoneId: encodeTypeId(ID_PREFIXES.shippingZone, zoneId),
    ...fields,
    price: { amount },
  };
}

function zoneBody({ id, name, countries, rates }: ShippingZone): ZoneBody {
  return {
    id: encodeTypeId(ID_PREFIXES.shippingZone, id),
    name,
    countries: countries.map((country) => ({
      countryCode: country.countryCode,
      regionCodes: [...country.regionCodes],
    })),
    rates: rates.map(rateBody),
  };
}

/** The fields a request gives, without those it leaves out. */
function given<T extends object>(fields: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  // Verified boundary: only the entries without a value are dropped.
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };
}

@Controller()
export class ShippingController {
  readonly #useCases: ShippingUseCases;

  constructor(@Inject(ShippingUseCases) useCases: ShippingUseCases) {
    this.#useCases = useCases;
  }

  @Endpoint(listShippingZones)
  async listZones(
    @ContractInput() { query }: RouteInput<typeof listShippingZones>,
  ): Promise<RouteReplyBody<typeof listShippingZones, 200>> {
    const after = orProblem(decodeCursor(query.cursor, LIST_SORT, LIST_POSITION));
    const zones = await this.#useCases.listZones(
      // One more than the page: it tells whether there is a next one.
      query.limit + 1,
      // Verified boundary: the cursor's schema checked that the identifier is a UUID.
      after === null ? null : { position: after[0], id: after[1] as Uuid },
    );
    const page = pageOf(zones, query.limit, LIST_SORT, ({ position, id }) => [position, id]);
    return { data: page.data.map(zoneBody), page: page.page };
  }

  @Endpoint(createShippingZone)
  async createZone(
    @ContractInput() { body }: RouteInput<typeof createShippingZone>,
  ): Promise<ZoneBody> {
    const zone = orProblem(await this.#useCases.createZone(body));
    noteAudit({ name: zone.name });
    return zoneBody(zone);
  }

  @Endpoint(getShippingZone)
  async getZone(
    @ContractInput() { params }: RouteInput<typeof getShippingZone>,
  ): Promise<ZoneBody> {
    return zoneBody(orProblem(await this.#useCases.zone(zoneUuid(params.shippingZoneId))));
  }

  @Endpoint(updateShippingZone)
  async updateZone(
    @ContractInput() { params, body }: RouteInput<typeof updateShippingZone>,
  ): Promise<ZoneBody> {
    const changes: Partial<ZoneFields> = given(body);
    const zone = orProblem(
      await this.#useCases.updateZone(zoneUuid(params.shippingZoneId), changes),
    );
    noteAudit({ name: zone.name });
    return zoneBody(zone);
  }

  @Endpoint(deleteShippingZone)
  async deleteZone(
    @ContractInput() { params }: RouteInput<typeof deleteShippingZone>,
  ): Promise<void> {
    orProblem(await this.#useCases.deleteZone(zoneUuid(params.shippingZoneId)));
  }

  @Endpoint(listShippingRates)
  async listRates(
    @ContractInput() { params }: RouteInput<typeof listShippingRates>,
  ): Promise<RouteReplyBody<typeof listShippingRates, 200>> {
    const zone = orProblem(await this.#useCases.zone(zoneUuid(params.shippingZoneId)));
    return { data: zone.rates.map(rateBody) };
  }

  @Endpoint(createShippingRate)
  async createRate(
    @ContractInput() { params, body }: RouteInput<typeof createShippingRate>,
  ): Promise<RateBody> {
    const { price, ...fields } = body;
    const rate = orProblem(
      await this.#useCases.createRate(zoneUuid(params.shippingZoneId), {
        ...fields,
        amount: price.amount,
      }),
    );
    noteAudit({ name: rate.name });
    return rateBody(rate);
  }

  @Endpoint(updateShippingRate)
  async updateRate(
    @ContractInput() { params, body }: RouteInput<typeof updateShippingRate>,
  ): Promise<RateBody> {
    const { price, ...fields } = body;
    const changes: Partial<RateFields> = {
      ...given(fields),
      ...(price === undefined ? {} : { amount: price.amount }),
    };
    const rate = orProblem(
      await this.#useCases.updateRate(rateUuid(params.shippingRateId), changes),
    );
    noteAudit({ name: rate.name });
    return rateBody(rate);
  }

  @Endpoint(deleteShippingRate)
  async deleteRate(
    @ContractInput() { params }: RouteInput<typeof deleteShippingRate>,
  ): Promise<void> {
    orProblem(await this.#useCases.deleteRate(rateUuid(params.shippingRateId)));
  }
}
