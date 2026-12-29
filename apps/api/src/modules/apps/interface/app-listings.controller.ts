// The marketplace in the Admin API (P8.5.1; ADR-029): the listings a partner sends, and what a
// store finds. The tenant interceptor admits whoever looks from a store.
import { Controller, Req } from '@nestjs/common';
import {
  type AppSubmission,
  getMarketplaceApp,
  listAppSubmissions,
  listMarketplaceApps,
  type MarketplaceApp,
  type RouteInput,
  type RouteReplyBody,
  submitAppListing,
  withdrawAppListing,
} from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';

import { ContractInput, CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import { decodeCursor, pageOf } from '../../../runtime/http/pagination.ts';
import { orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { OrganizationAccess } from '../../tenancy/index.ts';
import { AppListings, type MarketplaceEntry } from '../application/app-listings.ts';
import type { ListingRecord } from '../application/app-ports.ts';
import { appUuid } from './organization-apps.controller.ts';

const POSITION = z.tuple([z.string(), z.uuid()]);

export const listingBody = (listing: ListingRecord): z.input<typeof AppSubmission> => ({
  id: encodeTypeId(ID_PREFIXES.appSubmission, listing.id),
  appId: encodeTypeId(ID_PREFIXES.app, listing.appId),
  name: listing.name,
  tagline: listing.tagline,
  description: listing.description,
  category: listing.category,
  installUrl: listing.installUrl,
  supportEmail: listing.supportEmail,
  privacyUrl: listing.privacyUrl,
  permissions: [...listing.permissions],
  eventTopics: [...listing.eventTopics],
  extensions: [...listing.extensions],
  status: listing.status,
  note: listing.note,
  submittedAt: listing.createdAt.toISOString(),
  decidedAt: listing.decidedAt?.toISOString() ?? null,
});

const entryBody = ({
  developer,
  isInstalled,
  listing,
}: MarketplaceEntry): z.input<typeof MarketplaceApp> => ({
  appId: encodeTypeId(ID_PREFIXES.app, listing.appId),
  name: listing.name,
  tagline: listing.tagline,
  category: listing.category,
  developer: developer.name,
  isInstalled,
});

@Controller()
export class AppListingsController {
  readonly #listings: AppListings;
  readonly #access: Pick<OrganizationAccess, 'manager'>;

  constructor(listings: AppListings, access: OrganizationAccess) {
    this.#listings = listings;
    this.#access = access;
  }

  @Endpoint(listAppSubmissions)
  async submissions(
    @ContractInput() { params }: RouteInput<typeof listAppSubmissions>,
    @Req() request: FastifyRequest,
  ): Promise<RouteReplyBody<typeof listAppSubmissions, 200>> {
    const { organizationId } = orProblem(
      await this.#access.manager(request.headers.cookie, params.orgId),
    );
    return { data: (await this.#listings.listOf(organizationId)).map(listingBody) };
  }

  @Endpoint(submitAppListing)
  async submit(
    @ContractInput() { body, params }: RouteInput<typeof submitAppListing>,
    @Req() request: FastifyRequest,
  ): Promise<RouteReplyBody<typeof submitAppListing, 201>> {
    const manager = orProblem(await this.#access.manager(request.headers.cookie, params.orgId));
    return listingBody(
      orProblem(await this.#listings.submit(manager, appUuid(params.appId), body)),
    );
  }

  @Endpoint(withdrawAppListing)
  async withdraw(
    @ContractInput() { params }: RouteInput<typeof withdrawAppListing>,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    const manager = orProblem(await this.#access.manager(request.headers.cookie, params.orgId));
    orProblem(await this.#listings.withdraw(manager, appUuid(params.appId)));
  }

  @Endpoint(listMarketplaceApps)
  async search(
    @ContractInput() { query }: RouteInput<typeof listMarketplaceApps>,
  ): Promise<RouteReplyBody<typeof listMarketplaceApps, 200>> {
    const { category = null, cursor, limit } = query;
    const search = query.query === undefined || query.query === '' ? null : query.query;
    const sort = `name:${category ?? ''}:${search ?? ''}`;
    const position = orProblem(decodeCursor(cursor, sort, POSITION));
    const found = await this.#listings.search({
      query: search,
      category,
      // Verified boundary: the cursor's schema checked that the identifier is a UUID.
      after: position === null ? null : { name: position[0], id: position[1] as Uuid },
      limit: limit + 1,
    });
    const { data, page } = pageOf(found, limit, sort, ({ listing }) => [listing.name, listing.id]);
    return { data: data.map(entryBody), page };
  }

  @Endpoint(getMarketplaceApp)
  async detail(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params }: RouteInput<typeof getMarketplaceApp>,
  ): Promise<RouteReplyBody<typeof getMarketplaceApp, 200>> {
    const entry = orProblem(await this.#listings.detail(store.storeId, appUuid(params.appId)));
    const { developer, installUrl, listing } = entry;
    return {
      ...entryBody(entry),
      description: listing.description,
      websiteUrl: developer.websiteUrl,
      supportEmail: listing.supportEmail,
      privacyUrl: listing.privacyUrl,
      permissions: [...listing.permissions],
      extensions: [...listing.extensions],
      listedAt: (listing.decidedAt ?? listing.createdAt).toISOString(),
      installUrl,
    };
  }
}
