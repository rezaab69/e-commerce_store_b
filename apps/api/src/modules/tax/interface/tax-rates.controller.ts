// Tax rates in the Admin API (API design §10.2; TAX-002). The tenant interceptor admits the caller to
// the store, checks the route's permission and opens the store's unit of work.
import { Controller, Inject } from '@nestjs/common';
import {
  createTaxRate,
  deleteTaxRate,
  listTaxRates,
  type RouteInput,
  type RouteReplyBody,
  updateTaxRate,
} from '@sb/contracts';
import { decodeTypeId, encodeTypeId, ID_PREFIXES, notFoundError, type Uuid } from '@sb/core';
import { z } from 'zod';

import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { ContractInput, Endpoint } from '../../../runtime/http/endpoint.ts';
import { decodeCursor, pageOf } from '../../../runtime/http/pagination.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import { TaxRateUseCases } from '../application/tax-rates.ts';
import type { TaxRateRecord } from '../domain/tax-rates.ts';

type RateBody = RouteReplyBody<typeof updateTaxRate, 200>;

const LIST_POSITION = z.tuple([z.string(), z.string(), z.string(), z.uuid()]);
const LIST_SORT = 'place:asc';

/** The UUID of a TypeID the contract has checked. */
function rateUuid(id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES.taxRate, id);
  if (!decoded.ok) throw new AppErrorException(notFoundError('Tax rate'));
  return decoded.value;
}

function rateBody({ id, countryCode, regionCode, name, rate }: TaxRateRecord): RateBody {
  return { id: encodeTypeId(ID_PREFIXES.taxRate, id), countryCode, regionCode, name, rate };
}

function audited(record: TaxRateRecord): RateBody {
  const { countryCode, regionCode, name, rate } = record;
  noteAudit({ countryCode, regionCode, name, rate });
  return rateBody(record);
}

@Controller()
export class TaxRatesController {
  readonly #useCases: TaxRateUseCases;

  constructor(@Inject(TaxRateUseCases) useCases: TaxRateUseCases) {
    this.#useCases = useCases;
  }

  @Endpoint(listTaxRates)
  async list(
    @ContractInput() { query }: RouteInput<typeof listTaxRates>,
  ): Promise<RouteReplyBody<typeof listTaxRates, 200>> {
    const after = orProblem(decodeCursor(query.cursor, LIST_SORT, LIST_POSITION));
    const rates = await this.#useCases.list(
      // One more than the page: it tells whether there is a next one.
      query.limit + 1,
      after === null
        ? null
        : // Verified boundary: the cursor's schema checked that the identifier is a UUID.
          { countryCode: after[0], regionCode: after[1], name: after[2], id: after[3] as Uuid },
    );
    const page = pageOf(rates, query.limit, LIST_SORT, (rate) => [
      rate.countryCode,
      rate.regionCode,
      rate.name,
      rate.id,
    ]);
    return { data: page.data.map(rateBody), page: page.page };
  }

  @Endpoint(createTaxRate)
  async create(@ContractInput() { body }: RouteInput<typeof createTaxRate>): Promise<RateBody> {
    return audited(orProblem(await this.#useCases.create(body)));
  }

  @Endpoint(updateTaxRate)
  async update(
    @ContractInput() { params, body }: RouteInput<typeof updateTaxRate>,
  ): Promise<RateBody> {
    const { countryCode, regionCode, name, rate } = body;
    return audited(
      orProblem(
        await this.#useCases.update(rateUuid(params.taxRateId), {
          ...(countryCode === undefined ? {} : { countryCode }),
          ...(regionCode === undefined ? {} : { regionCode }),
          ...(name === undefined ? {} : { name }),
          ...(rate === undefined ? {} : { rate }),
        }),
      ),
    );
  }

  @Endpoint(deleteTaxRate)
  async delete(@ContractInput() { params }: RouteInput<typeof deleteTaxRate>): Promise<void> {
    orProblem(await this.#useCases.delete(rateUuid(params.taxRateId)));
  }
}
