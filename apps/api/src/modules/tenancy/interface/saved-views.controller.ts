// Saved views of the admin's lists (P8.7.5). The tenant interceptor admits the caller, checks
// `store:read` and opens the store's unit of work; the use cases check the list's own permission.
import { Controller, Inject } from '@nestjs/common';
import {
  createSavedView,
  deleteSavedView,
  listSavedViews,
  type RouteInput,
  type RouteReplyBody,
} from '@sb/contracts';
import { decodeTypeId, encodeTypeId, ID_PREFIXES, notFoundError } from '@sb/core';

import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { ContractInput, CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import { permits, type StoreContext } from '../../../runtime/tenant/store-context.ts';
import { SavedViews, type SavedViewOf, type ViewActor } from '../application/saved-views.ts';

type ViewBody = RouteReplyBody<typeof createSavedView, 201>;

const actorOf = (store: StoreContext): ViewActor => ({
  userId: store.actor.kind === 'user' ? store.actor.userId : null,
  may: (permission) => permits(store, permission),
});

const viewBody = ({ id, list, name, query, deletable, createdAt }: SavedViewOf): ViewBody => ({
  id: encodeTypeId(ID_PREFIXES.savedView, id),
  list,
  name,
  query: { ...query },
  deletable,
  createdAt: createdAt.toISOString(),
});

@Controller()
export class SavedViewsController {
  readonly #views: SavedViews;

  constructor(@Inject(SavedViews) views: SavedViews) {
    this.#views = views;
  }

  @Endpoint(listSavedViews)
  async list(
    @CurrentStore() store: StoreContext,
    @ContractInput() { query }: RouteInput<typeof listSavedViews>,
  ): Promise<RouteReplyBody<typeof listSavedViews, 200>> {
    return { data: orProblem(await this.#views.list(actorOf(store), query.list)).map(viewBody) };
  }

  @Endpoint(createSavedView)
  async create(
    @CurrentStore() store: StoreContext,
    @ContractInput() { body }: RouteInput<typeof createSavedView>,
  ): Promise<ViewBody> {
    const view = orProblem(await this.#views.save(actorOf(store), body));
    // The search may hold a shopper's name: the audit log says only which fields it narrows.
    noteAudit({ list: view.list, name: view.name });
    return viewBody(view);
  }

  @Endpoint(deleteSavedView)
  async delete(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params }: RouteInput<typeof deleteSavedView>,
  ): Promise<void> {
    const id = decodeTypeId(ID_PREFIXES.savedView, params.savedViewId);
    if (!id.ok) throw new AppErrorException(notFoundError('Saved view'));
    const view = orProblem(await this.#views.delete(actorOf(store), id.value));
    noteAudit({ list: view.list, name: view.name });
  }
}
