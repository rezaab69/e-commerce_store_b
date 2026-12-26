// Sample data in the Admin API (API design §10.1; P5.9.2), in the store's unit of work.
import { Controller, Inject } from '@nestjs/common';
import { addSampleData, getSampleData, removeSampleData, type RouteReplyBody } from '@sb/contracts';
import { type CurrencyCode, invariant } from '@sb/core';

import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import { orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { StoreDirectory } from '../../tenancy/index.ts';
import { SampleData } from '../application/sample-data.ts';

type Counts = RouteReplyBody<typeof getSampleData, 200>;

@Controller()
export class SampleDataController {
  readonly #samples: SampleData;
  readonly #stores: Pick<StoreDirectory, 'publicStore'>;

  constructor(
    @Inject(SampleData) samples: SampleData,
    @Inject(StoreDirectory) stores: Pick<StoreDirectory, 'publicStore'>,
  ) {
    this.#samples = samples;
    this.#stores = stores;
  }

  @Endpoint(getSampleData)
  async counts(): Promise<Counts> {
    return { ...(await this.#samples.counts()) };
  }

  @Endpoint(addSampleData)
  async add(@CurrentStore() { storeId }: StoreContext): Promise<Counts> {
    const store = await this.#stores.publicStore(storeId);
    invariant(store !== null, `Store ${storeId} is not provisioned`);
    const added = orProblem(
      await this.#samples.add({
        id: storeId,
        // Verified boundary: the registry holds currencies the platform knows.
        currency: store.currencyCode as CurrencyCode,
        locale: store.defaultLocale,
      }),
    );
    noteAudit({ ...added });
    return { ...added };
  }

  @Endpoint(removeSampleData)
  async remove(): Promise<void> {
    noteAudit({ ...(await this.#samples.remove()) });
  }
}
